// CPanel web protocol client.
//
// Deliberately DOM free: everything the page needs arrives through the
// `events` callbacks, so this file can also be imported by a plain Node
// script and driven against a real CPanel websocket for testing.

const ACK_TIMEOUT_MS = 20000;
const PING_EVERY_MS = 30000;
const MAX_BACKOFF_MS = 30000;

function randomId(length) {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    let out = "";
    for (let i = 0; i < length; i += 1) {
        out += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
    }
    return out;
}

export class CPanelClient {
    constructor(options) {
        const opts = options || {};
        this.url = opts.url;
        this.token = opts.token || "";
        this.profile = opts.profile || {};
        this.jobId = opts.jobId || ("web-" + randomId(12));
        this.events = opts.events || {};
        this.allowReconnect = opts.reconnect !== false;

        this.ws = null;
        this.status = "idle";
        this.sessionId = null;
        this.role = null;
        this.rtt = null;
        this.attempts = 0;
        this.stopped = false;
        this.participants = [];
        this.pending = new Map();
        this.pingTimer = null;
        this.reconnectTimer = null;
        this.lastPingAt = 0;
        this.ackSeq = 0;
    }

    state() {
        return {
            status: this.status,
            sessionId: this.sessionId,
            role: this.role,
            rtt: this.rtt,
            attempts: this.attempts,
            jobId: this.jobId,
            participants: this.participants.length
        };
    }

    // ---- plumbing -------------------------------------------------------

    _emit(name, payload) {
        const hook = this.events[name];
        if (typeof hook === "function") {
            try {
                hook(payload);
            } catch (error) {
                if (typeof console !== "undefined") console.error("[cpanel] event handler failed", error);
            }
        }
    }

    _setStatus(status) {
        this.status = status;
        this._emit("onUpdate", this.state());
    }

    _notice(kind, title, text) {
        this._emit("onNotice", { kind: kind, title: title, text: text });
    }

    _send(payload) {
        if (!this.ws || this.ws.readyState !== 1) return false;
        try {
            this.ws.send(JSON.stringify(payload));
            return true;
        } catch (error) {
            return false;
        }
    }

    connect() {
        this.stopped = false;
        this.attempts = 0;
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
        this._open();
    }

    _open() {
        if (this.stopped || !this.url) return;

        this._setStatus(this.attempts === 0 ? "connecting" : "reconnecting");

        let socket;
        try {
            socket = new WebSocket(this.url);
        } catch (error) {
            this._notice("error", "Connection failed", String(error && error.message ? error.message : error));
            this._scheduleReconnect();
            return;
        }
        this.ws = socket;

        socket.addEventListener("open", () => {
            if (this.ws !== socket) return;
            this.attempts = 0;
            this._send({
                type: "register",
                userId: Number(this.profile.userId) || 0,
                username: String(this.profile.username || "web"),
                displayName: String(this.profile.displayName || this.profile.username || "web"),
                placeId: 0,
                jobId: this.jobId,
                placeVersion: 0,
                devToken: this.token || undefined
            });
            this._startHeartbeat();
            this._emit("onUpdate", this.state());
        });

        socket.addEventListener("message", (event) => {
            if (this.ws !== socket) return;
            this._route(event.data);
        });

        socket.addEventListener("close", () => {
            if (this.ws !== socket) return;
            this._onClose();
        });

        socket.addEventListener("error", () => {
            // A close event always follows; nothing to do here beyond letting
            // the reconnect logic take over.
        });
    }

    disconnect() {
        this.stopped = true;
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
        this._stopHeartbeat();
        this._settlePending(false, "disconnected");
        const socket = this.ws;
        this.ws = null;
        if (socket) {
            try {
                socket.close();
            } catch (error) {
                // already closed
            }
        }
        this.sessionId = null;
        this.role = null;
        this._setStatus("closed");
    }

    _closeSocket() {
        const socket = this.ws;
        this.ws = null;
        this._stopHeartbeat();
        if (socket) {
            try {
                socket.close();
            } catch (error) {
                // already closed
            }
        }
    }

    _scheduleReconnect() {
        if (this.stopped || !this.allowReconnect) return;
        this.attempts += 1;
        const base = Math.pow(2, Math.min(this.attempts - 1, 5)) * 1000;
        const delay = Math.min(MAX_BACKOFF_MS, base) + Math.random() * 1000;
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            this._open();
        }, delay);
        this._setStatus("reconnecting");
    }

    _onClose() {
        this._stopHeartbeat();
        this._settlePending(false, "connection lost");
        this.sessionId = null;
        this.role = null;

        if (this.stopped) {
            this._setStatus("closed");
            return;
        }
        if (!this.allowReconnect) {
            this._setStatus("closed");
            this._notice("error", "Disconnected", "The websocket closed.");
            return;
        }
        this._scheduleReconnect();
    }

    _startHeartbeat() {
        this._stopHeartbeat();
        this.pingTimer = setInterval(() => {
            if (this.status === "connected") {
                this.lastPingAt = (typeof performance !== "undefined" ? performance.now() : Date.now());
                this._send({ type: "ping" });
            }
        }, PING_EVERY_MS);
    }

    _stopHeartbeat() {
        if (this.pingTimer) {
            clearInterval(this.pingTimer);
            this.pingTimer = null;
        }
    }

    // ---- routing --------------------------------------------------------

    _route(text) {
        let message;
        try {
            message = JSON.parse(text);
        } catch (error) {
            return;
        }
        if (!message || typeof message.type !== "string") return;

        switch (message.type) {
            case "welcome":
                this._onWelcome(message);
                break;
            case "participants":
                this._setParticipants(message.list);
                break;
            case "ack":
                this._resolveAck(message);
                break;
            case "ping":
                this._send({ type: "pong" });
                break;
            case "pong":
                if (this.lastPingAt) {
                    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
                    this.rtt = Math.round(now - this.lastPingAt);
                    this.lastPingAt = 0;
                    this._emit("onUpdate", this.state());
                }
                break;
            case "participant_joined":
                if (message.participant) {
                    this._upsertParticipant(message.participant);
                }
                break;
            case "participant_left":
                this.participants = this.participants.filter((entry) => entry.sessionId !== message.sessionId);
                this._emit("onParticipants", this.participants);
                this._emit("onParticipantLeft", message);
                break;
            case "error":
                this._onServerError(message);
                break;
            default:
                break;
        }
    }

    _onWelcome(message) {
        this.sessionId = message.sessionId;
        this.role = message.role;

        if (message.role !== "developer") {
            this.stopped = true;
            this._closeSocket();
            this._setStatus("denied");
            this._notice(
                "error",
                "Developer access denied",
                message.listed === false
                    ? "This user id is not in access.json on your websocket."
                    : "The websocket did not grant a developer role - check your token."
            );
            return;
        }

        this._setStatus("connected");
        this._notice("success", "Connected", "Signed in as a CPanel developer.");
        this.requestParticipants();
    }

    _onServerError(message) {
        const code = String(message.code || "error");
        const text = String(message.message || code);

        if (code === "duplicate_session") {
            this.stopped = true;
            this._closeSocket();
            this._setStatus("closed");
            this._notice("error", "Session replaced", "Another CPanel session took over this login.");
            return;
        }
        if (code === "rate_limited") {
            this._notice("warn", "Rate limited", text);
            return;
        }
        this._notice("error", "Server error", text);
    }

    // ---- participants ---------------------------------------------------

    // The dashboard never lists the developer's own session (same rule as the
    // Lua client, which drops participant_joined for its own sessionId).
    _isSelf(sessionId) {
        return !!this.sessionId && sessionId === this.sessionId;
    }

    _setParticipants(list) {
        if (!Array.isArray(list)) return;
        this.participants = list.filter((entry) => entry && typeof entry.sessionId === "string" && !this._isSelf(entry.sessionId));
        this._emit("onParticipants", this.participants);
    }

    _upsertParticipant(participant) {
        if (!participant || typeof participant.sessionId !== "string" || this._isSelf(participant.sessionId)) return;
        const index = this.participants.findIndex((entry) => entry.sessionId === participant.sessionId);
        if (index >= 0) this.participants[index] = participant;
        else this.participants.push(participant);
        this._emit("onParticipants", this.participants);
    }

    requestParticipants() {
        return this._send({ type: "participants" });
    }

    // ---- commands -------------------------------------------------------

    _resolveAck(message) {
        const requestId = String(message.requestId || "");
        const pending = this.pending.get(requestId);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pending.delete(requestId);
        pending.resolve({
            ok: message.ok === true,
            message: typeof message.message === "string" ? message.message : ""
        });
    }

    _settlePending(ok, reason) {
        for (const [requestId, pending] of Array.from(this.pending.entries())) {
            clearTimeout(pending.timer);
            this.pending.delete(requestId);
            pending.resolve({ ok: ok, message: reason });
        }
    }

    command(targetSessionId, action, args) {
        return new Promise((resolve) => {
            if (this.status !== "connected") {
                resolve({ ok: false, message: "not connected" });
                return;
            }
            if (typeof targetSessionId !== "string" || targetSessionId === "") {
                resolve({ ok: false, message: "no participant selected" });
                return;
            }

            this.ackSeq += 1;
            const requestId = "web" + Date.now().toString(36) + this.ackSeq + randomId(6);
            const timer = setTimeout(() => {
                if (this.pending.has(requestId)) {
                    this.pending.delete(requestId);
                    resolve({ ok: false, message: "no response (timeout)" });
                }
            }, ACK_TIMEOUT_MS);

            this.pending.set(requestId, { resolve: resolve, timer: timer });

            const sent = this._send({
                type: "command",
                target: targetSessionId,
                action: action,
                args: args || {},
                requestId: requestId
            });

            if (!sent) {
                clearTimeout(timer);
                this.pending.delete(requestId);
                resolve({ ok: false, message: "could not send command" });
            }
        });
    }
}
