import { CPanelClient } from "./client.js";

const $ = (id) => document.getElementById(id);

const els = {
    statusPill: $("status-pill"),
    statusDot: $("status-dot"),
    statusText: $("status-text"),
    setup: $("setup"),
    app: $("app"),
    fUrl: $("f-url"),
    fToken: $("f-token"),
    fUser: $("f-user"),
    fUid: $("f-uid"),
    fJson: $("f-json"),
    sJson: $("s-json"),
    btnConnect: $("btn-connect"),
    btnExport: $("btn-export"),
    btnImport: $("btn-import"),
    setupNote: $("setup-note"),
    counts: $("counts"),
    search: $("search"),
    participants: $("participants"),
    selfInfo: $("self-info"),
    selection: $("selection"),
    statusline: $("statusline"),
    tabs: $("tabs"),
    toasts: $("toasts"),
    sessionKv: $("session-kv"),
    theme: $("s-theme"),
    refresh: $("s-refresh"),
};

const state = {
    client: null,
    participants: [],
    selected: null,
    lastRefresh: 0,
    connected: false,
};

const SETTINGS_KEY = "cpanel.web.settings";
const LOGIN_KEY = "cpanel.web.login";
// Identity (username + user id) only lives for this tab, so it is gone the
// moment the tab closes - sessionStorage instead of localStorage.
const IDENTITY_KEY = "cpanel.web.identity";

// ---- small helpers ------------------------------------------------------

function el(tag, props, children) {
    const node = document.createElement(tag);
    if (props) {
        for (const [key, value] of Object.entries(props)) {
            if (key === "class") node.className = value;
            else if (key === "text") node.textContent = value;
            else node.setAttribute(key, value);
        }
    }
    for (const child of children || []) {
        if (child) node.append(child);
    }
    return node;
}

function toast(kind, title, text) {
    const box = el("div", { class: "toast " + (kind || "info") }, [
        el("b", { text: title || "" }),
        el("span", { text: text || "" }),
    ]);
    els.toasts.append(box);
    setTimeout(() => {
        box.classList.add("gone");
        setTimeout(() => box.remove(), 400);
    }, 4200);
}

function setStatus(mode, text) {
    els.statusPill.className = "pill " + mode;
    els.statusText.textContent = text;
}

function setPaneStatus(pane, text) {
    if (pane === "dashboard" && els.statusline) {
        els.statusline.textContent = text;
    }
}

function readJson(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch {
        return fallback;
    }
}

function writeJson(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // private mode / storage full - the session still works, it just wont persist
    }
}

function readIdentity() {
    const identity = readJson(IDENTITY_KEY, null);
    if (identity && typeof identity === "object") {
        return {
            username: String(identity.username || "").trim(),
            userId: Number.parseInt(identity.userId, 10) || 0,
        };
    }
    return null;
}

function saveIdentity(username, userId) {
    const identity = {
        username: String(username || "").trim(),
        userId: Number.parseInt(userId, 10) || 0,
    };
    if (!identity.username && !identity.userId) return identity;
    try {
        sessionStorage.setItem(IDENTITY_KEY, JSON.stringify(identity));
    } catch {
        // storage blocked - the session still works, it just wont prefill
    }
    return identity;
}

function applyTheme(name) {
    const themes = ["", "midnight", "amethyst", "crimson", "emerald", "ocean", "oled", "minimal"];
    const map = {
        Midnight: "midnight",
        Amethyst: "amethyst",
        Crimson: "crimson",
        Emerald: "emerald",
        Ocean: "ocean",
        "OLED Blue": "oled",
        Minimal: "minimal",
    };
    document.documentElement.setAttribute("data-theme", map[name] || "");
}

// ---- login --------------------------------------------------------------

function loginPayload() {
    return {
        websocket: els.fUrl.value.trim(),
        devToken: els.fToken.value.trim(),
        username: els.fUser.value.trim(),
        userId: parseInt(els.fUid.value, 10) || 0,
    };
}

function applyLogin(login) {
    if (!login || typeof login !== "object") return;
    const url = login.websocket || login.url || login.wss || "";
    const token = login.devToken || login.token || "";
    const username = login.username || login.user || "";
    const userId = login.userId || login.id || 0;
    if (url) els.fUrl.value = String(url);
    if (token) els.fToken.value = String(token);
    if (username) els.fUser.value = String(username);
    if (userId) els.fUid.value = String(userId);
}

async function doConnect() {
    const url = els.fUrl.value.trim();
    const token = els.fToken.value.trim();
    const username = els.fUser.value.trim();
    let userId = parseInt(els.fUid.value, 10) || 0;

    if (!/^wss?:\/\//i.test(url)) {
        toast("error", "Invalid websocket url", "It has to start with wss:// (or ws://).");
        return;
    }
    if (!token) {
        toast("error", "Missing developer token", "Paste the CPANEL_DEV_TOKEN of your websocket.");
        return;
    }

    const originalLabel = els.btnConnect.textContent;

    if (!userId && username) {
        els.btnConnect.textContent = "Resolving…";
        els.btnConnect.disabled = true;
        let resolved = null;
        try {
            const response = await fetch("/api/roblox-user?username=" + encodeURIComponent(username));
            resolved = await response.json();
        } catch {
            resolved = null;
        }
        els.btnConnect.disabled = false;
        els.btnConnect.textContent = originalLabel;

        if (!resolved || typeof resolved.userId !== "number") {
            toast("error", "Username lookup failed", (resolved && resolved.error) || "Roblox lookup is unavailable, paste your user id instead.");
            return;
        }
        userId = resolved.userId;
        els.fUid.value = String(userId);
        if (resolved.username) els.fUser.value = resolved.username;
    }

    if (!userId) {
        toast("error", "Missing identity", "Enter your Roblox username or user id so participants know who is controlling them.");
        return;
    }

    writeJson(LOGIN_KEY, loginPayload());
    saveIdentity(els.fUser.value.trim(), userId);

    startClient({ url, token, userId, username: els.fUser.value.trim() || "web" });
}

function startClient(login) {
    if (state.client) {
        state.client.disconnect();
        state.client = null;
    }

    els.setup.hidden = true;
    els.app.hidden = false;

    state.selected = null;
    renderSelection();

    const client = new CPanelClient({
        url: login.url,
        token: login.token,
        profile: {
            userId: login.userId,
            username: login.username,
            displayName: login.username,
        },
        events: {
            onUpdate(info) {
                setStatus(
                    info.status === "connected" ? "ok" : info.status === "denied" ? "error" : "warn",
                    info.status === "connected"
                        ? "Online"
                        : info.status === "reconnecting"
                          ? "Reconnecting…"
                          : info.status === "denied"
                            ? "Denied"
                            : info.status === "connecting"
                              ? "Connecting…"
                              : "Offline"
                );
                state.connected = info.status === "connected";
                els.selfInfo.textContent = state.connected
                    ? "session " + (info.sessionId || "?") + " · " + (info.role || "?") + (info.rtt ? " · " + info.rtt + "ms" : "")
                    : "Not registered";
                renderSessionKv(info);
                if (info.status === "connected") refreshParticipants(true);
            },
            onNotice(message) {
                const kind = message.kind === "success" ? "success" : message.kind === "warn" ? "warn" : "error";
                toast(kind, message.title, message.text);
            },
            onParticipants(list) {
                state.participants = list;
                if (state.selected) {
                    const still = list.find((entry) => entry.sessionId === state.selected.sessionId);
                    state.selected = still || null;
                }
                renderParticipants();
                renderSelection();
            },
            onParticipantLeft(message) {
                if (state.selected && state.selected.sessionId === message.sessionId) {
                    state.selected = null;
                    renderSelection();
                    toast("warn", "Participant left", "The selected participant disconnected.");
                }
            },
        },
    });

    state.client = client;
    client.connect();
}

function disconnectClient() {
    if (state.client) {
        state.client.disconnect();
        state.client = null;
    }
    state.connected = false;
    state.participants = [];
    state.selected = null;
    renderParticipants();
    renderSelection();
    els.selfInfo.textContent = "Not registered";
    setStatus("off", "Offline");
    els.app.hidden = true;
    els.setup.hidden = false;
}

function refreshParticipants(force) {
    if (!state.client) return;
    const interval = (parseInt(els.refresh.value, 10) || 5) * 1000;
    const now = Date.now();
    if (force || now - state.lastRefresh > interval) {
        state.lastRefresh = now;
        state.client.requestParticipants();
    }
}

// ---- participants list --------------------------------------------------

function participantLabel(entry) {
    return entry.displayName && entry.displayName !== entry.username
        ? entry.displayName + " (@" + entry.username + ")"
        : entry.username || String(entry.userId || "unknown");
}

// A browser cannot teleport you itself - it can only hand the join request to
// the Roblox app through its protocol handler, which is what this link does.
function robloxJoinUrl(entry) {
    const placeId = Number.parseInt(entry.placeId, 10) || 0;
    const jobId = String(entry.jobId || "").trim();
    if (!placeId) return "";
    if (jobId) {
        return "https://www.roblox.com/games/start?placeId=" + placeId + "&gameInstanceId=" + encodeURIComponent(jobId);
    }
    return "https://www.roblox.com/games/" + placeId;
}

function openRobloxServer(entry) {
    const url = robloxJoinUrl(entry);
    if (!url) {
        toast("warn", "Nothing to join", "This participant is not reporting a place id.");
        return;
    }
    const opened = window.open(url, "_blank");
    if (!opened) {
        toast("warn", "Popup blocked", "Your browser blocked the new tab - allow popups for this site.");
        return;
    }
    toast(
        "info",
        "Joining " + participantLabel(entry) + "…",
        jobIdLabel(entry) + "A new tab opened; Roblox should launch and drop you into their server."
    );
}

function jobIdLabel(entry) {
    return entry.jobId ? "Server " + String(entry.jobId).slice(0, 8) + "… " : "";
}

function renderParticipants() {
    const query = (els.search.value || "").trim().toLowerCase();
    els.participants.replaceChildren();

    const visible = state.participants.filter((entry) => {
        if (!query) return true;
        return [entry.username, entry.displayName, String(entry.userId), String(entry.placeId), String(entry.jobId)]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(query));
    });

    els.counts.textContent = state.participants.length + " online";

    if (visible.length === 0) {
        els.participants.append(el("li", { class: "pempty", text: "No participants connected yet." }));
        return;
    }

    for (const entry of visible) {
        const item = el("li", {
            class: "pitem" + (state.selected && state.selected.sessionId === entry.sessionId ? " active" : ""),
        });

        const avatar = el("img", { class: "avatar", alt: "" });
        avatar.loading = "lazy";
        avatar.src = entry.thumbnail
            ? entry.thumbnail
            : "https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=" + encodeURIComponent(entry.userId) + "&size=150x150&format=Png&isCircular=false";

        const meta = el("div", { class: "pmeta" }, [
            el("b", { text: participantLabel(entry) }),
            el("span", {
                text: [entry.userId ? "id " + entry.userId : "", entry.placeId ? "place " + entry.placeId : ""]
                    .filter(Boolean)
                    .join(" · "),
            }),
        ]);

        item.append(avatar, meta);

        if (entry.role === "developer") {
            item.append(el("i", { class: "tag", text: "dev" }));
        }

        const joinBtn = el("button", { class: "joinbtn", type: "button", text: "Join" });
        joinBtn.title = "Open Roblox and join their server";
        joinBtn.addEventListener("click", (event) => {
            event.stopPropagation();
            openRobloxServer(entry);
        });
        item.append(joinBtn);

        item.addEventListener("click", () => {
            state.selected = entry;
            renderParticipants();
            renderSelection();
            setPaneStatus("dashboard", "Selected " + participantLabel(entry));
        });

        els.participants.append(item);
    }
}

function renderSelection() {
    const target = state.selected;
    if (!target) {
        els.selection.replaceChildren(el("div", { class: "empty", text: "Select a participant on the left to run actions on them." }));
        return;
    }

    const avatar = el("img", { class: "big", alt: "" });
    avatar.src = target.thumbnail
        ? target.thumbnail
        : "https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=" + encodeURIComponent(target.userId) + "&size=150x150&format=Png&isCircular=false";

    const info = el("div", { class: "sinfo" }, [
        el("b", { text: participantLabel(target) }),
        el("span", {
            text: [
                target.userId ? "UserId " + target.userId : "",
                target.placeId ? "Place " + target.placeId : "",
                target.jobId ? "Job " + target.jobId : "",
                target.placeVersion ? "Version " + target.placeVersion : "",
            ]
                .filter(Boolean)
                .join("  ·  "),
        }),
    ]);

    const badges = el("div", { class: "badges" });
    if (target.role === "developer") badges.append(el("i", { class: "badge", text: "developer" }));
    if (target.ackMs || target.rtt) badges.append(el("i", { class: "badge", text: (target.ackMs || target.rtt) + "ms" }));

    const joinBtn = el("button", { class: "button ghost", type: "button", text: "Join their server" });
    joinBtn.addEventListener("click", () => openRobloxServer(target));

    els.selection.replaceChildren(avatar, info, badges, joinBtn);
}

// ---- action plumbing ----------------------------------------------------

async function runAction(pane, actionKey, args, label) {
    if (!state.client || !state.connected) {
        toast("warn", "Not connected", "Connect first.");
        setPaneStatus(pane, "Not connected");
        return;
    }
    if (!state.selected) {
        toast("warn", "No participant", "Select a participant in the list first.");
        setPaneStatus(pane, "Select a participant first");
        return;
    }
    if (state.selected.role === "developer") {
        toast("error", "Blocked", "Developer sessions cannot be targeted.");
        setPaneStatus(pane, "Developer sessions cannot be targeted");
        return;
    }

    setPaneStatus(pane, label + " — working…");
    const result = await state.client.command(state.selected.sessionId, actionKey, args || {});
    const text = result.ok ? result.message || "done" : result.message || "failed";
    setPaneStatus(pane, (result.ok ? "✓ " : "✗ ") + text);
    toast(result.ok ? "success" : "error", label, text);
}

function controlNumber(id, label, def) {
    const input = el("input", { id, type: "number", value: String(def ?? 0) });
    const node = el("label", { class: "ctrl" }, [el("span", { text: label }), input]);
    return { node, get: () => parseFloat(input.value), set: (value) => { input.value = String(value ?? 0); } };
}

function controlText(id, label, def, placeholder) {
    const input = el("input", { id, type: "text", value: def ? String(def) : "", placeholder: placeholder || "" });
    if (placeholder) input.placeholder = placeholder;
    const node = el("label", { class: "ctrl" }, [el("span", { text: label }), input]);
    return { node, get: () => input.value.trim(), set: (value) => { input.value = value ? String(value) : ""; } };
}

function controlSlider(id, label, min, max, step, def) {
    const input = el("input", { id, type: "range", min: String(min), max: String(max), step: String(step) });
    input.value = String(def);
    const out = el("output", { text: String(def) });
    input.addEventListener("input", () => {
        out.textContent = input.value;
    });
    const node = el("label", { class: "ctrl slider" }, [el("span", { text: label }), el("div", { class: "srow" }, [input, out])]);
    return { node, get: () => parseFloat(input.value) };
}

function controlColor(id, label, def) {
    const input = el("input", { id, type: "color", value: def || "#ffffff" });
    const node = el("label", { class: "ctrl" }, [el("span", { text: label }), input]);
    return { node, get: () => input.value };
}

function actionButton(pane, label, action, build, variant) {
    const button = el("button", { class: "button " + (variant || "ghost"), type: "button", text: label });
    button.addEventListener("click", async () => {
        if (button.dataset.busy) return;
        const args = build ? build() : {};
        if (args === false) return;
        button.dataset.busy = "1";
        button.disabled = true;
        try {
            await runAction(pane, action, args, label);
        } finally {
            delete button.dataset.busy;
            button.disabled = false;
        }
    });
    return button;
}

function makeCard(pane, spec) {
    const card = el("div", { class: "card" });
    card.append(el("h3", { text: spec.title }));
    if (spec.hint) card.append(el("p", { class: "hint-text", text: spec.hint }));

    const controls = (spec.controls || []).map((control) => control);
    if (controls.length) {
        const row = el("div", { class: "ctrl-row gap wrap" });
        for (const control of controls) row.append(control.node);
        card.append(row);
    }

    const buttonRow = el("div", { class: "ctrl-row gap" });
    buttonRow.append(actionButton(pane, spec.label || "Run", spec.action, spec.build, "primary"));
    if (spec.secondary) {
        buttonRow.append(actionButton(pane, spec.secondary.label, spec.secondary.action, spec.build, "ghost"));
    }
    for (const extra of spec.extras || []) {
        buttonRow.append(actionButton(pane, extra.label, extra.action, extra.build || spec.build, "ghost"));
    }
    card.append(buttonRow);
    return card;
}

function mountCards(containerId, pane, specs) {
    const container = $(containerId);
    container.replaceChildren();
    for (const spec of specs) {
        container.append(makeCard(pane, spec));
    }
}

function hexToRgb(id) {
    const hex = String($(id).value || "#ffffff").replace("#", "").trim();
    const value = Number.parseInt(hex, 16);
    if (!Number.isFinite(value)) return { r: 255, g: 255, b: 255 };
    return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

function controlSeconds(id, def) {
    return controlNumber(id, "Seconds", def ?? 5);
}

function secondsValue(id, def) {
    const value = parseFloat($(id).value);
    if (!Number.isFinite(value) || value <= 0) return def ?? 5;
    return Math.min(Math.max(value, 0.2), 120);
}

function mountVisualPane() {
    mountCards("cards-visual", "visual", [
        {
            title: "Screen flash",
            hint: "A full-screen white flash that fades out.",
            controls: [controlSeconds("c-flash-dur", 0.6)],
            build: () => ({ duration: secondsValue("c-flash-dur", 0.6) }),
            action: "screen_flash",
            label: "Flash",
        },
        {
            title: "Blur",
            hint: "Blurs their screen until the time runs out.",
            controls: [
                controlSlider("c-blur", "Intensity", 1, 56, 1, 24),
                controlSeconds("c-blur-dur", 5),
            ],
            build: () => ({
                intensity: Math.round(parseFloat($("c-blur").value)) || 24,
                duration: secondsValue("c-blur-dur", 5),
            }),
            action: "blur",
            label: "Blur",
        },
        {
            title: "Grayscale",
            hint: "Removes all color from their screen.",
            controls: [controlSeconds("c-gray-dur", 5)],
            build: () => ({ duration: secondsValue("c-gray-dur", 5) }),
            action: "grayscale",
            label: "Apply",
        },
        {
            title: "Invert colors",
            hint: "Inverts the colors on their screen.",
            controls: [controlSeconds("c-invert-dur", 5)],
            build: () => ({ duration: secondsValue("c-invert-dur", 5) }),
            action: "invert_colors",
            label: "Apply",
        },
        {
            title: "Color effect",
            hint: "Tints their whole screen with a color.",
            controls: [
                controlColor("c-colorfx", "Tint", "#ffffff"),
                controlSeconds("c-colorfx-dur", 5),
            ],
            build: () => ({ ...hexToRgb("c-colorfx"), duration: secondsValue("c-colorfx-dur", 5) }),
            action: "color_effect",
            label: "Apply",
        },
        {
            title: "Screen tint",
            hint: "A colored overlay over their screen.",
            controls: [
                controlColor("c-tint", "Color", "#ff3c3c"),
                controlSeconds("c-tint-dur", 5),
            ],
            build: () => ({ ...hexToRgb("c-tint"), duration: secondsValue("c-tint-dur", 5) }),
            action: "screen_tint",
            label: "Tint",
        },
        {
            title: "Field of view",
            hint: "Widens or narrows their camera FOV, then restores it when the time runs out.",
            controls: [
                controlSlider("c-fov", "Amount", 1, 80, 1, 30),
                controlSeconds("c-fov-dur", 5),
            ],
            build: () => ({
                amount: Math.round(parseFloat($("c-fov").value)) || 30,
                duration: secondsValue("c-fov-dur", 5),
            }),
            action: "fov_increase",
            label: "Widen",
            secondary: { action: "fov_decrease", label: "Narrow" },
            extras: [{ label: "Reset", action: "fov_reset", build: () => ({}) }],
        },
        {
            title: "Restore visual",
            hint: "Removes every visual effect and restores the camera.",
            action: "restore_visual",
            label: "Restore",
        },
        {
            title: "Status",
            hint: "Asks the participant which effects are active.",
            action: "query_effects",
            label: "Refresh status",
        },
    ]);
}

function mountFunPane() {
    mountCards("cards-fun", "fun", [
        {
            title: "Highlight",
            hint: "Colors their character with a highlight.",
            controls: [
                controlColor("c-hl", "Color", "#3c82ff"),
                controlSeconds("c-hl-dur", 5),
            ],
            build: () => ({ ...hexToRgb("c-hl"), duration: secondsValue("c-hl-dur", 5) }),
            action: "highlight",
            label: "Highlight",
        },
        {
            title: "Outline",
            hint: "Outline-only highlight around their character.",
            controls: [
                controlColor("c-outline", "Color", "#ffffff"),
                controlSeconds("c-outline-dur", 5),
            ],
            build: () => ({ ...hexToRgb("c-outline"), duration: secondsValue("c-outline-dur", 5) }),
            action: "outline",
            label: "Outline",
        },
        {
            title: "Sparkles",
            hint: "Particle emitter on their character.",
            controls: [
                controlColor("c-spark", "Color", "#3c82ff"),
                controlSeconds("c-spark-dur", 5),
            ],
            build: () => ({ ...hexToRgb("c-spark"), duration: secondsValue("c-spark-dur", 5) }),
            action: "particle_effect",
            label: "Sparkle",
        },
        {
            title: "Nameplate",
            hint: "Shows a plate above their head.",
            controls: [
                controlText("c-nameplate", "Text", "CPanel", "Your text"),
                controlSeconds("c-nameplate-dur", 5),
            ],
            build: () => ({
                text: $("c-nameplate").value.trim() || "CPanel",
                duration: secondsValue("c-nameplate-dur", 5),
            }),
            action: "nameplate",
            label: "Show nameplate",
        },
        {
            title: "Overhead notification",
            hint: "A pulsing message above their head.",
            controls: [
                controlText("c-overhead", "Text", "CPanel was here!", "Your text"),
                controlSeconds("c-overhead-dur", 5),
            ],
            build: () => ({
                text: $("c-overhead").value.trim() || "CPanel was here!",
                duration: secondsValue("c-overhead-dur", 5),
            }),
            action: "overhead_notify",
            label: "Show",
        },
        {
            title: "Confetti",
            hint: "Falling confetti on their screen.",
            controls: [controlSeconds("c-confetti-dur", 5)],
            build: () => ({ duration: secondsValue("c-confetti-dur", 5) }),
            action: "confetti",
            label: "Confetti",
        },
        {
            title: "Camera shake",
            hint: "Shakes their camera until the time runs out.",
            controls: [
                controlSlider("c-shake", "Intensity", 0.02, 1, 0.01, 0.15),
                controlSeconds("c-shake-dur", 5),
            ],
            build: () => ({
                intensity: parseFloat($("c-shake").value) || 0.15,
                duration: secondsValue("c-shake-dur", 5),
            }),
            action: "camera_shake",
            label: "Shake",
        },
        {
            title: "Camera zoom",
            hint: "Zooms their camera all the way in and locks it.",
            controls: [controlSeconds("c-zoom-dur", 5)],
            build: () => ({ duration: secondsValue("c-zoom-dur", 5) }),
            action: "camera_zoom",
            label: "Zoom in",
        },
        {
            title: "Lighting mood",
            hint: "Colored lighting with bloom.",
            controls: [
                controlColor("c-light", "Color", "#ffd296"),
                controlSeconds("c-light-dur", 5),
            ],
            build: () => ({ ...hexToRgb("c-light"), duration: secondsValue("c-light-dur", 5) }),
            action: "lighting_effect",
            label: "Apply",
        },
        {
            title: "Distortion",
            hint: "Pulsing color distortion on their screen.",
            controls: [controlSeconds("c-distort-dur", 5)],
            build: () => ({ duration: secondsValue("c-distort-dur", 5) }),
            action: "distortion",
            label: "Distort",
        },
        {
            title: "Vignette",
            hint: "Dark vignette around their screen edges.",
            controls: [controlSeconds("c-vignette-dur", 5)],
            build: () => ({ duration: secondsValue("c-vignette-dur", 5) }),
            action: "vignette",
            label: "Vignette",
        },
        {
            title: "Stop effects",
            hint: "Stops everything, or restores the defaults.",
            action: "stop_all_effects",
            label: "Stop all",
            secondary: { action: "restore_default_effects", label: "Restore defaults" },
        },
    ]);
}

function mountAudioPane() {
    const container = $("cards-audio");
    container.replaceChildren();

    // Playback card: sound id + Play / Pause / Stop in one row.
    const idControl = controlText("c-audio-id", "Sound id", "", "1234567890");
    const playbackCard = el("div", { class: "card" });
    playbackCard.append(el("h3", { text: "Playback" }));
    playbackCard.append(el("p", {
        class: "hint-text",
        text: "Paste a Roblox audio asset id (plain numbers or an rbxassetid:// link). Pause and Stop act on whatever is playing.",
    }));
    const controlRow = el("div", { class: "ctrl-row gap wrap" });
    controlRow.append(idControl.node);
    playbackCard.append(controlRow);

    const buttonRow = el("div", { class: "ctrl-row gap" });
    const playBuild = () => {
        const assetId = idControl.get();
        if (!assetId) {
            toast("warn", "Missing sound id", "Enter a Roblox audio asset id first.");
            return false;
        }
        return { assetId, volume: 1 };
    };
    buttonRow.append(actionButton("audio", "Play", "play_sound", playBuild, "primary"));
    buttonRow.append(actionButton("audio", "Pause", "pause_sound", null, "ghost"));
    buttonRow.append(actionButton("audio", "Stop", "stop_sound", null, "ghost"));
    playbackCard.append(buttonRow);
    container.append(playbackCard);

    const specs = [
        {
            title: "Volume",
            hint: "Volume of the sound that is currently playing (0.10 – 10.00).",
            controls: [controlSlider("c-audio-vol", "Volume", 0.1, 10, 0.1, 1)],
            build: () => ({ volume: parseFloat($("c-audio-vol").value) || 1 }),
            action: "set_volume",
            label: "Set volume",
            secondary: { action: "restore_volume", label: "Restore" },
        },
        {
            title: "Status",
            hint: "Asks the participant what it is playing right now.",
            action: "query_audio_status",
            label: "Refresh status",
        },
        {
            title: "Stop all",
            hint: "Stops every CPanel sound on the participant.",
            action: "stop_all_sounds",
            label: "Stop all sounds",
        },
    ];
    for (const spec of specs) {
        container.append(makeCard("audio", spec));
    }
}

function mountPanes() {
    mountCards("cards-quick", "dashboard", [
        {
            title: "Kick",
            hint: "Removes the selected participant from this server.",
            action: "kick",
            label: "Kick",
        },
        {
            title: "Notify",
            hint: "Shows a notification on the selected participant.",
            controls: [controlText("c-notify-msg", "Message", "hello from the web dashboard")],
            build: () => {
                const text = $("c-notify-msg").value.trim();
                if (!text) {
                    toast("warn", "Empty message", "Type a message to send first.");
                    return false;
                }
                return { text };
            },
            action: "notify",
            label: "Send",
        },
        {
            title: "Bring",
            hint: "Web clients have no character, so the participant looks your username up in its own server and walks over. It uses the Roblox identity you connected as.",
            build: () => {
                const identity = readIdentity() || {};
                const profile = (state.client && state.client.profile) || {};
                const profileName = profile.username && profile.username !== "web" ? profile.username : "";
                const username = identity.username || profileName;
                const userId = identity.userId || Number(profile.userId) || 0;
                if (!username && !userId) {
                    toast("warn", "No identity", "Set your Roblox username (or user id) on the login screen so the participant can find you.");
                    return false;
                }
                saveIdentity(username, userId);
                return { username: username || undefined, userId: userId || undefined };
            },
            action: "bring",
            label: "Bring to me",
        },
    ]);

    mountCards("cards-general", "general", [
        {
            title: "Respawn",
            hint: "Forces the selected participant to respawn.",
            action: "respawn",
            label: "Respawn",
        },
        {
            title: "Freeze / unfreeze",
            hint: "Freeze anchors the character in place, unfreeze releases it and restores movement.",
            action: "freeze",
            label: "Freeze",
            secondary: { action: "unfreeze", label: "Unfreeze" },
        },
        {
            title: "Fling",
            hint: "Launches the character with a strong velocity in a randomly chosen direction.",
            controls: [
                controlSlider("c-fling-power", "Power", 1, 10, 1, 5),
            ],
            build: () => ({
                force: Math.round(parseFloat($("c-fling-power").value)) || 5,
            }),
            action: "fling",
            label: "Fling",
        },
        {
            title: "Kill",
            hint: "Sets the humanoid health to zero.",
            action: "kill",
            label: "Kill",
        },
    ]);

    mountAudioPane();

    mountVisualPane();

    mountFunPane();
}

// ---- settings / session -------------------------------------------------

function renderSessionKv(info) {
    const rows = [
        ["Session", info.sessionId || "-"],
        ["Role", info.role || "-"],
        ["Latency", info.rtt ? info.rtt + " ms" : "-"],
        ["Reconnects", String(info.attempts || 0)],
        ["Job id", info.jobId || "-"],
        ["Participants", String(info.participants || 0)],
    ];
    els.sessionKv.replaceChildren();
    for (const [key, value] of rows) {
        els.sessionKv.append(el("div", { class: "kvrow" }, [el("span", { text: key }), el("b", { text: value })]));
    }
}

// ---- wiring -------------------------------------------------------------

function init() {
    const settings = readJson(SETTINGS_KEY, {});
    if (settings.theme) {
        els.theme.value = settings.theme;
        applyTheme(settings.theme);
    }
    if (settings.refresh) els.refresh.value = String(settings.refresh);

    const login = readJson(LOGIN_KEY, null);
    if (login) applyLogin(login);

    // Fill in whatever identity this tab already knows (it dies with the tab).
    const identity = readIdentity();
    if (identity) {
        if (!els.fUser.value && identity.username) els.fUser.value = identity.username;
        if (!els.fUid.value && identity.userId) els.fUid.value = String(identity.userId);
    }

    els.theme.addEventListener("change", () => {
        applyTheme(els.theme.value);
        writeJson(SETTINGS_KEY, { ...readJson(SETTINGS_KEY, {}), theme: els.theme.value });
    });
    els.refresh.addEventListener("change", () => {
        writeJson(SETTINGS_KEY, { ...readJson(SETTINGS_KEY, {}), refresh: els.refresh.value });
    });

    els.btnConnect.addEventListener("click", doConnect);
    els.search.addEventListener("input", renderParticipants);

    // Typing an identity in the setup form keeps it for this tab too.
    const persistSetupIdentity = () => saveIdentity(els.fUser.value.trim(), parseInt(els.fUid.value, 10) || 0);
    els.fUser.addEventListener("change", persistSetupIdentity);
    els.fUid.addEventListener("change", persistSetupIdentity);

    els.btnExport.addEventListener("click", async () => {
        const json = JSON.stringify(loginPayload(), null, 2);
        els.fJson.value = json;
        els.sJson.value = json;
        try {
            await navigator.clipboard.writeText(json);
            toast("success", "Exported", "Login JSON copied to your clipboard.");
        } catch {
            toast("info", "Exported", "Login JSON written into the box below.");
        }
    });

    els.btnImport.addEventListener("click", () => {
        const raw = els.fJson.value.trim() || els.sJson.value.trim();
        if (!raw) {
            toast("warn", "Nothing to import", "Paste a login JSON first.");
            return;
        }
        try {
            applyLogin(JSON.parse(raw));
            writeJson(LOGIN_KEY, loginPayload());
            toast("success", "Imported", "Login details filled in.");
        } catch {
            toast("error", "Invalid JSON", "That is not a valid JSON table.");
        }
    });

    const sExport = $("s-export");
    const sImport = $("s-import");
    const sCopy = $("s-copy");
    const sForget = $("s-forget");
    const sDisconnect = $("s-disconnect");

    if (sExport) {
        sExport.addEventListener("click", async () => {
            const json = JSON.stringify(loginPayload(), null, 2);
            els.sJson.value = json;
            try {
                await navigator.clipboard.writeText(json);
                toast("success", "Exported", "Login JSON copied.");
            } catch {
                toast("info", "Exported", "Login JSON written into the box.");
            }
        });
    }
    if (sImport) {
        sImport.addEventListener("click", () => {
            try {
                applyLogin(JSON.parse(els.sJson.value));
                writeJson(LOGIN_KEY, loginPayload());
                toast("success", "Imported", "Login details filled in. Reconnect to apply.");
            } catch {
                toast("error", "Invalid JSON", "That is not a valid JSON table.");
            }
        });
    }
    if (sCopy) {
        sCopy.addEventListener("click", async () => {
            try {
                await navigator.clipboard.writeText(els.sJson.value);
                toast("success", "Copied", "Login JSON copied.");
            } catch {
                toast("error", "Clipboard blocked", "Your browser refused clipboard access.");
            }
        });
    }
    if (sForget) {
        sForget.addEventListener("click", () => {
            try {
                localStorage.removeItem(LOGIN_KEY);
            } catch {
                // ignore
            }
            els.fUrl.value = "";
            els.fToken.value = "";
            els.fUser.value = "";
            els.fUid.value = "";
            toast("success", "Forgotten", "Saved login cleared from this browser.");
        });
    }
    if (sDisconnect) {
        sDisconnect.addEventListener("click", () => {
            disconnectClient();
            toast("info", "Disconnected", "Signed out of the websocket.");
        });
    }

    els.tabs.addEventListener("click", (event) => {
        const button = event.target.closest(".tab");
        if (!button) return;
        for (const tab of els.tabs.querySelectorAll(".tab")) tab.classList.toggle("active", tab === button);
        for (const pane of document.querySelectorAll(".pane")) {
            pane.hidden = pane.id !== "pane-" + button.dataset.pane;
        }
    });

    mountPanes();
    renderParticipants();
    renderSelection();
    setStatus("off", "Offline");

    setInterval(() => refreshParticipants(false), 2000);

    if (login && login.websocket && login.devToken && (login.userId || login.username)) {
        doConnect();
    }
}

init();
