// Posts notifications to Apple's push service for the Marquee iPhone/iPad app.
// Apple's service only speaks HTTP/2, which Python's standard library does not; Node does.
// The server runs this with one job on standard input and reads one line of JSON back:
//   in:  { "host": "api.push.apple.com", "items": [ { "path", "headers", "body" } ] }
//   out: { "results": [ { "status", "body" } ] }      or      { "error": "..." }
// Nothing is read from the command line, so the sender's token never shows in a process list.
import http2 from "node:http2";

let raw = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) raw += chunk;

let job;
try { job = JSON.parse(raw); } catch { console.log(JSON.stringify({ error: "bad job" })); process.exit(1); }
if (!/^api(\.sandbox)?\.push\.apple\.com$/.test(job.host || "")) { console.log(JSON.stringify({ error: "bad host" })); process.exit(1); }

const client = http2.connect("https://" + job.host);
client.on("error", (e) => { console.log(JSON.stringify({ error: String(e && e.message || e) })); process.exit(1); });

const results = [];
for (const it of job.items || []) {
  results.push(await new Promise((resolve) => {
    const req = client.request({ ":method": "POST", ":path": it.path, ...it.headers });
    let status = 0, data = "";
    req.setEncoding("utf8");
    req.on("response", (h) => { status = h[":status"] || 0; });
    req.on("data", (d) => { data += d; });
    req.on("end", () => resolve({ status, body: data.slice(0, 300) }));
    req.on("error", (e) => resolve({ status: 0, body: String(e && e.message || e) }));
    req.setTimeout(15000, () => { req.close(); resolve({ status: 0, body: "timeout" }); });
    req.end(it.body);
  }));
}
client.close();
console.log(JSON.stringify({ results }));
