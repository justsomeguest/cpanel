export async function onRequestGet(request) {
    const steps = [];
    try {
        steps.push("entered");
        const raw = request.url;
        steps.push("typeof url=" + typeof raw);
        const parsed = new URL(raw);
        steps.push("URL constructed");
        const param = parsed.searchParams.get("username");
        steps.push("param=" + JSON.stringify(param));
        const response = new Response(JSON.stringify({ ok: true, steps: steps }), {
            status: 200,
            headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
        steps.push("response built");
        return response;
    } catch (error) {
        return new Response("THROWN: " + String(error) + "\nsteps: " + steps.join(" -> "), {
            status: 200,
            headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
    }
}
