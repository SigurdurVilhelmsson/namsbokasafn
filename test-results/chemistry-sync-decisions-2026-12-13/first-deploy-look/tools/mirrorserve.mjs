// Serves the copied deployed site as nginx does (try_files $uri $uri/ /200.html): the paused books'
// own prerendered pages with the app build they were deployed with, /content/ from the copied live
// content, and every shared asset as copied. With a fourth argument, /styles/content.css is that file
// instead, and with a fifth, /styles/print.css: what a paused book's pages get once a deploy replaces
// the shared stylesheets.
// usage: node mirrorserve.mjs <port> <mirror dir> <live-content dir> [content.css] [print.css]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const [port, mirror, content, css, printCss] = process.argv.slice(2);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.webmanifest': 'application/manifest+json', '.xml': 'application/xml', '.txt': 'text/plain' };
const file = (p) => { try { return fs.statSync(p).isFile() ? p : null; } catch { return null; } };
http.createServer((req, res) => {
	const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
	if (url.includes('..')) { res.writeHead(400); return res.end(); }
	let f = null;
	if (css && url === '/styles/content.css') f = css;
	else if (printCss && url === '/styles/print.css') f = printCss;
	else if (url.startsWith('/content/')) f = file(path.join(content, url.slice('/content/'.length)));
	else f = file(path.join(mirror, url)) || file(path.join(mirror, url, 'index.html')) || file(path.join(mirror, url.replace(/\/$/, '') + '.html'));
	let status = 200;
	if (!f) {
		if (url.startsWith('/content/') || url.startsWith('/_app/') || url.startsWith('/downloads/')) { res.writeHead(404); return res.end(); }
		f = path.join(mirror, '200.html');
	}
	res.writeHead(status, { 'content-type': TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
	fs.createReadStream(f).pipe(res);
}).listen(Number(port), '127.0.0.1', () => console.log(`serving ${mirror} on ${port}${css ? ' with ' + css : ''}${printCss ? ' and ' + printCss : ''}`));
