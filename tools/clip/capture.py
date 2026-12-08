#!/usr/bin/env python3
"""Render a match replay as a vertical 1080x1920 TikTok mp4 (30-60 s).
usage: python3 tools/clip/capture.py REPLAY.json OUT.mp4 [--duration 45] [--fps 30] [--title 3] [--end 4]
Needs: python playwright + chromium, ffmpeg. Deterministic: frames are rendered one by one."""
import argparse, functools, http.server, os, shutil, socketserver, subprocess, tempfile, threading, urllib.parse
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
PUB = os.path.join(HERE, '..', '..', 'viewer', 'public')

class H(http.server.SimpleHTTPRequestHandler):
    replay = None
    def translate_path(self, path):
        p = urllib.parse.urlparse(path).path
        if p == '/replay.json': return self.replay
        for base in (HERE, PUB):
            cand = os.path.join(base, p.lstrip('/'))
            if os.path.isfile(cand): return cand
        return os.path.join(HERE, p.lstrip('/'))
    def log_message(self, *a): pass

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('replay'); ap.add_argument('out')
    ap.add_argument('--duration', type=float, default=45); ap.add_argument('--fps', type=int, default=30)
    ap.add_argument('--title', type=float, default=3); ap.add_argument('--end', type=float, default=4)
    a = ap.parse_args()
    a.duration = max(30, min(60, a.duration))
    H.replay = os.path.abspath(a.replay)
    srv = socketserver.TCPServer(('127.0.0.1', 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
    tmp = tempfile.mkdtemp(prefix='cww-clip-')
    url = f'http://127.0.0.1:{srv.server_address[1]}/clip.html?replay=/replay.json&duration={a.duration}&fps={a.fps}&title={a.title}&end={a.end}'
    n = int(a.duration * a.fps)
    with sync_playwright() as p:
        b = p.chromium.launch(); pg = b.new_page(viewport={'width': 1080, 'height': 1920}, device_scale_factor=1)
        pg.goto(url); pg.wait_for_function('window.READY === true')
        for i in range(n):
            pg.evaluate(f'window.renderAt({i / a.fps})')
            pg.screenshot(path=os.path.join(tmp, f'f{i:05d}.png'))
        b.close()
    srv.shutdown()
    os.makedirs(os.path.dirname(os.path.abspath(a.out)) or '.', exist_ok=True)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', str(a.fps), '-i', os.path.join(tmp, 'f%05d.png'),
                    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'medium', '-crf', '20', '-movflags', '+faststart', a.out], check=True)
    shutil.rmtree(tmp)
    print(f'wrote {a.out} ({n} frames, {a.duration}s @ {a.fps}fps)')

if __name__ == '__main__':
    main()
