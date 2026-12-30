const html = `<!doctype html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#111115">
    <meta name="description" content="CPanel web dashboard - control connected CPanel participants from your browser, no executor required.">
    <title>CPanel - Web dashboard</title>
    <link rel="icon" type="image/png" href="/logo.png">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
    <link rel="stylesheet" href="/web/app.css">
</head>
<body>
    <div class="ambient one"></div><div class="ambient two"></div>

    <header class="topbar">
        <a class="brand" href="/" aria-label="CPanel home"><img src="/logo.png" alt=""><span>CPanel</span></a>
        <nav class="topnav" aria-label="Main navigation">
            <span class="pill" id="status-pill"><i class="dot" id="status-dot"></i><span id="status-text">Offline</span></span>
            <a href="/">Home</a>
            <a href="/raw" target="_blank" rel="noreferrer">Raw source <span>&#8599;</span></a>
        </nav>
    </header>

    <main class="wrap">

        <section class="setup" id="setup">
            <div class="setup-card">
                <div class="eyebrow"><span class="status-dot"></span> Web dashboard</div>
                <h1>Control your panel<br><span>from the browser.</span></h1>
                <p class="lead">Same WebSocket protocol as the in-game client, no executor on your side. Paste your websocket url, developer token and Roblox username to sign in.</p>

                <div class="field">
                    <label for="f-url">WebSocket url</label>
                    <input id="f-url" type="text" placeholder="wss://your-websocket.onrender.com" spellcheck="false" autocomplete="off">
                </div>

                <div class="field">
                    <label for="f-token">Developer token <span class="hint">CPANEL_DEV_TOKEN</span></label>
                    <input id="f-token" type="password" placeholder="token from your websocket environment" spellcheck="false" autocomplete="off">
                </div>

                <div class="field-row">
                    <div class="field">
                        <label for="f-user">Roblox username</label>
                        <input id="f-user" type="text" placeholder="YourUsername" spellcheck="false" autocomplete="off">
                    </div>
                    <div class="field narrow">
                        <label for="f-uid">User ID <span class="hint">auto</span></label>
                        <input id="f-uid" type="text" inputmode="numeric" placeholder="resolved for you" spellcheck="false" autocomplete="off">
                    </div>
                </div>

                <div class="button-row">
                    <button class="button primary" id="btn-connect" type="button">Connect</button>
                    <button class="button ghost" id="btn-export" type="button">Copy login JSON</button>
                    <button class="button ghost" id="btn-import" type="button">Import JSON</button>
                </div>

                <textarea id="f-json" rows="4" spellcheck="false" placeholder='Paste {"websocket":"wss://...","devToken":"...","username":"..."} here, then press Import JSON'></textarea>

                <p class="note" id="setup-note">Your login stays in this browser (localStorage) so you do not have to paste it again. Use the settings tab to clear it.</p>
            </div>

            <div class="setup-side">
                <div class="callout warn">
                    <b>What the web client cannot do</b>
                    <p><b>Spectate</b> and <b>Join / server hop</b> need an executor inside Roblox, because they move your own camera or teleport your own client. Everything else, including <b>Bring</b>, runs on the participant.</p>
                </div>
                <div class="callout">
                    <b>How Bring works here</b>
                    <p>You have no character in the browser, so Bring sends your Roblox username and the participant looks you up in <i>its</i> server and walks over. You have to actually be in that server for it to work.</p>
                </div>
                <div class="callout">
                    <b>Participants still need the script</b>
                    <p>CPanel only controls players that are running a script with the CPanel client. This page is just another developer session on your websocket.</p>
                </div>
            </div>
        </section>

        <section class="app" id="app" hidden>
            <div class="banner" id="limits-banner">
                <b>No spectate, no join.</b> Camera and TeleportService actions live in the executor client - this page can only send commands.
            </div>

            <div class="layout">
                <aside class="panel side">
                    <div class="panel-head">
                        <h2>Participants</h2>
                        <span class="count" id="counts">0 online</span>
                    </div>
                    <input class="search" id="search" type="search" placeholder="Search name, user id, place..." spellcheck="false">
                    <ul class="plist" id="participants"></ul>
                    <div class="self" id="self-info">Not registered</div>
                </aside>

                <section class="panel main">
                    <div class="tabs" id="tabs" role="tablist">
                        <button class="tab active" type="button" data-pane="dashboard">Dashboard</button>
                        <button class="tab" type="button" data-pane="general">General</button>
                        <button class="tab" type="button" data-pane="audio">Audio</button>
                        <button class="tab" type="button" data-pane="visual">Visual</button>
                        <button class="tab" type="button" data-pane="fun">Fun</button>
                        <button class="tab" type="button" data-pane="settings">Settings</button>
                    </div>

                    <div class="pane" id="pane-dashboard">
                        <div class="selection" id="selection">
                            <div class="empty">Select a participant on the left to run actions on them.</div>
                        </div>
                        <div class="statusline" id="statusline">Idle</div>

                        <div class="cards" id="cards-quick"></div>
                    </div>

                    <div class="pane" id="pane-general" hidden><div class="cards" id="cards-general"></div></div>
                    <div class="pane" id="pane-audio" hidden><div class="cards" id="cards-audio"></div></div>
                    <div class="pane" id="pane-visual" hidden><div class="cards" id="cards-visual"></div></div>
                    <div class="pane" id="pane-fun" hidden><div class="cards" id="cards-fun"></div></div>

                    <div class="pane" id="pane-settings" hidden>
                        <div class="cards">
                            <div class="card">
                                <h3>Appearance</h3>
                                <div class="ctrl-row">
                                    <label for="s-theme">Theme</label>
                                    <select id="s-theme">
                                        <option>Default Dark</option>
                                        <option>Midnight</option>
                                        <option>Amethyst</option>
                                        <option>Crimson</option>
                                        <option>Emerald</option>
                                        <option>Ocean</option>
                                        <option>OLED Blue</option>
                                        <option>Minimal</option>
                                    </select>
                                </div>
                                <div class="ctrl-row">
                                    <label for="s-refresh">Participant refresh</label>
                                    <select id="s-refresh">
                                        <option value="2">2 seconds</option>
                                        <option value="5">5 seconds</option>
                                        <option value="10">10 seconds</option>
                                        <option value="30">30 seconds</option>
                                    </select>
                                </div>
                            </div>

                            <div class="card">
                                <h3>Login</h3>
                                <p class="hint-text">Export your websocket url, token and username as one JSON table, or paste one to import it.</p>
                                <textarea id="s-json" rows="5" spellcheck="false" placeholder='{"websocket":"wss://...","devToken":"...","username":"...","userId":0}'></textarea>
                                <div class="ctrl-row gap">
                                    <button class="button ghost" id="s-export" type="button">Export</button>
                                    <button class="button ghost" id="s-import" type="button">Import</button>
                                    <button class="button danger" id="s-forget" type="button">Forget saved login</button>
                                </div>
                                <div class="ctrl-row gap">
                                    <button class="button ghost" id="s-copy" type="button">Copy to clipboard</button>
                                    <button class="button danger" id="s-disconnect" type="button">Disconnect</button>
                                </div>
                            </div>

                            <div class="card">
                                <h3>Session</h3>
                                <div class="kv" id="session-kv"></div>
                            </div>
                        </div>
                    </div>
                </section>
            </div>
        </section>
    </main>

    <div class="toasts" id="toasts" aria-live="polite"></div>

    <script type="module" src="/web/app.js"></script>
</body>
</html>`;

export async function onRequestGet() {
    return new Response(html, {
        headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "public, max-age=120"
        }
    });
}
