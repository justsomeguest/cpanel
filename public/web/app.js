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
    bring: null,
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

// Fills the Bring fields from whatever identity this tab / session already
// knows, so the user never has to type it again.
function applyIdentityToBring(identity) {
    const bring = state.bring;
    if (!bring || !identity) return;
    if (!bring.username.get() && identity.username) bring.username.set(identity.username);
    if (!bring.userId.get() && identity.userId) bring.userId.set(identity.userId);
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
    applyIdentityToBring(readIdentity());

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

    els.selection.replaceChildren(avatar, info, badges);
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

function controlSelect(id, label, options, def) {
    const select = el("select", { id });
    for (const option of options) {
        const value = typeof option === "string" ? option : option.value;
        const text = typeof option === "string" ? option : option.label;
        const node = el("option", { value, text });
        if (value === def) node.selected = true;
        select.append(node);
    }
    const row = el("label", { class: "ctrl" }, [el("span", { text: label }), select]);
    return { node: row, get: () => select.value };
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
    const primary = el("button", { class: "button primary", type: "button", text: spec.label || "Run" });
    buttonRow.append(primary);
    if (spec.secondary) {
        const secondary = el("button", { class: "button ghost", type: "button", text: spec.secondary.label });
        secondary.addEventListener("click", async () => {
            const args = spec.build ? spec.build() : {};
            if (args === false) return;
            await runAction(pane, spec.secondary.action, args, spec.secondary.label);
        });
        buttonRow.append(secondary);
    }
    card.append(buttonRow);
    return card;
}

function mountCards(containerId, pane, specs) {
    const container = $(containerId);
    container.replaceChildren();
    for (const spec of specs) {
        const card = makeCard(pane, spec);
        const primary = card.querySelector(".button.primary");
        primary.addEventListener("click", async () => {
            if (primary.dataset.busy) return;
            const args = spec.build ? spec.build() : {};
            if (args === false) return;
            primary.dataset.busy = "1";
            primary.disabled = true;
            try {
                await runAction(pane, spec.action, args, spec.label || spec.title);
            } finally {
                delete primary.dataset.busy;
                primary.disabled = false;
            }
        });
        container.append(card);
    }
}

function mountEffects(containerId, pane, defs) {
    const container = $(containerId);
    container.replaceChildren();

    for (const group of defs) {
        const card = el("div", { class: "card" });
        card.append(el("h3", { text: group.title }));
        if (group.hint) card.append(el("p", { class: "hint-text", text: group.hint }));

        const list = el("div", { class: "chips" });
        for (const effect of group.effects) {
            const chip = el("button", { class: "chip", type: "button", text: effect.label });
            chip.addEventListener("click", async () => {
                await runAction(pane, group.action, { id: effect.id }, effect.label);
            });
            list.append(chip);
        }
        card.append(list);
        container.append(card);
    }
}

function mountPanes() {
    const identity = readIdentity() || { username: "", userId: 0 };
    const bringControls = {
        username: controlText("c-bring-user", "Your Roblox username", identity.username, "YourUsername"),
        userId: controlNumber("c-bring-uid", "Or user id (auto)", identity.userId),
    };

    // Keep the identity in this tab in sync as soon as it is typed anywhere.
    const persistBringIdentity = () => saveIdentity(bringControls.username.get(), bringControls.userId.get());
    bringControls.username.node.querySelector("input").addEventListener("change", persistBringIdentity);
    bringControls.userId.node.querySelector("input").addEventListener("change", persistBringIdentity);
    state.bring = bringControls;
    applyIdentityToBring(readIdentity());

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
            build: () => ({ message: $("c-notify-msg").value.trim() || "hello" }),
            action: "notify",
            label: "Send",
        },
        {
            title: "Bring",
            hint: "Web clients have no character, so the participant looks your username up in its own server and walks over. It defaults to who you connected as - only override the fields to bring someone else.",
            controls: [bringControls.username, bringControls.userId],
            build: () => {
                const identity = readIdentity() || {};
                const profile = (state.client && state.client.profile) || {};
                const profileName = profile.username && profile.username !== "web" ? profile.username : "";
                const username = bringControls.username.get() || identity.username || profileName;
                const userId = bringControls.userId.get() || identity.userId || Number(profile.userId) || 0;
                if (!username && !userId) {
                    toast("warn", "Who are you?", "Enter your Roblox username (or user id) so the participant can find you.");
                    return false;
                }
                saveIdentity(username, userId);
                applyIdentityToBring({ username, userId });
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
            hint: "Launches the character with a strong velocity.",
            controls: [
                controlSlider("c-fling-power", "Force", 1, 10, 1, 5),
                controlNumber("c-fling-dirx", "Direction X", 0),
                controlNumber("c-fling-diry", "Direction Y", 1),
                controlNumber("c-fling-dirz", "Direction Z", 0),
            ],
            build: () => ({
                force: Math.round(parseFloat($("c-fling-power").value)) || 5,
                x: parseFloat($("c-fling-dirx").value) || 0,
                y: parseFloat($("c-fling-diry").value) || 0,
                z: parseFloat($("c-fling-dirz").value) || 0,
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

    mountCards("cards-audio", "audio", [
        {
            title: "Play / pause",
            controls: [
                controlSelect("c-audio-state", "State", [
                    { value: "pause", label: "Pause" },
                    { value: "resume", label: "Play / resume" },
                    { value: "restart", label: "Restart" },
                ], "pause"),
            ],
            build: () => ({ state: $("c-audio-state").value }),
            action: "audio_state",
            label: "Apply",
        },
        {
            title: "Volume",
            controls: [controlSlider("c-audio-vol", "Volume", 0, 10, 0.1, 1)],
            build: () => ({ volume: $("c-audio-vol").value }),
            action: "audio_volume",
            label: "Set volume",
        },
        {
            title: "Speed",
            controls: [controlSlider("c-audio-speed", "Speed", 0.25, 4, 0.25, 1)],
            build: () => ({ speed: $("c-audio-speed").value }),
            action: "audio_speed",
            label: "Set speed",
        },
        {
            title: "Time position",
            controls: [controlNumber("c-audio-pos", "Seconds", 0)],
            build: () => ({ position: $("c-audio-pos").value }),
            action: "audio_seek",
            label: "Seek",
        },
        {
            title: "Shuffle",
            hint: "Replays the playlist in a random order.",
            action: "audio_shuffle",
            label: "Shuffle",
        },
        {
            title: "Clear playlist",
            hint: "Empties the playlist and stops playback.",
            action: "audio_clear",
            label: "Clear",
        },
    ]);

    mountEffects("cards-visual", "visual", [
        {
            title: "Skybox",
            hint: "Preset skies applied on the participant client.",
            action: "skybox",
            effects: [
                { id: "nebula", label: "Nebula" },
                { id: "sunset", label: "Sunset" },
                { id: "night", label: "Night" },
                { id: "day", label: "Day" },
                { id: "space", label: "Space" },
            ],
        },
        {
            title: "Particles",
            action: "particles",
            effects: [
                { id: "snow", label: "Snow" },
                { id: "rain", label: "Rain" },
                { id: "embers", label: "Embers" },
                { id: "confetti", label: "Confetti" },
                { id: "bubbles", label: "Bubbles" },
            ],
        },
        {
            title: "Ambience",
            action: "ambience",
            effects: [
                { id: "fog", label: "Fog" },
                { id: "clear", label: "Clear" },
                { id: "storm", label: "Storm" },
                { id: "heat", label: "Heat wave" },
            ],
        },
        {
            title: "Lighting",
            action: "lighting",
            effects: [
                { id: "bright", label: "Bright" },
                { id: "dim", label: "Dim" },
                { id: "night", label: "Midnight" },
                { id: "neon", label: "Neon" },
            ],
        },
        {
            title: "Restore",
            hint: "Puts every visual back to the default.",
            action: "restore_default_effects",
            effects: [
                { id: "", label: "Restore defaults" },
            ],
        },
    ]);

    mountEffects("cards-fun", "fun", [
        {
            title: "Spin",
            action: "fun_spin",
            effects: [
                { id: "slow", label: "Slow" },
                { id: "fast", label: "Fast" },
                { id: "chaos", label: "Chaos" },
            ],
        },
        {
            title: "Bounce",
            action: "fun_bounce",
            effects: [
                { id: "low", label: "Low" },
                { id: "high", label: "High" },
                { id: "moon", label: "Moon gravity" },
            ],
        },
        {
            title: "Confusion",
            action: "fun_confusion",
            effects: [
                { id: "mild", label: "Mild" },
                { id: "strong", label: "Strong" },
            ],
        },
        {
            title: "Ragdoll",
            action: "fun_ragdoll",
            effects: [
                { id: "on", label: "Ragdoll" },
                { id: "off", label: "Stand up" },
            ],
        },
    ]);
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
