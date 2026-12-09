'use strict';
// Tiny machine-load sampler for the live "compute" readout: CPU% (all cores, last ~2 s), RAM used%, GPU% (Windows GPU Engine counters,
// macOS IOAccelerator). Samples in the background and never blocks; snapshot() returns the latest numbers (gpu null if unknown).
const os = require('os'), { execFile } = require('child_process');
let prev = os.cpus(), cpu = 0, hist = [], gpu = null, started = false, timer = null, gtimer = null;
function sampleCpu() {
  const now = os.cpus(); let idle = 0, tot = 0;
  for (let i = 0; i < now.length; i++) { const a = prev[i].times, b = now[i].times; for (const k in b) tot += b[k] - a[k]; idle += b.idle - a.idle; }
  prev = now; const v = tot > 0 ? Math.round(100 * (1 - idle / tot)) : 0; hist.push(v); if (hist.length > 2) hist.shift();
  cpu = Math.round(hist.reduce((a, b) => a + b, 0) / hist.length);
}
function sampleGpu() {
  if (process.platform === 'darwin') {
    execFile('/usr/sbin/ioreg', ['-r', '-d', '1', '-w0', '-c', 'IOAccelerator'], { timeout: 3000 }, (e, out) => {
      if (e) return; const m = /"Device Utilization %"=(\d+)/.exec(out); if (m) gpu = +m[1];
    });
  } else if (process.platform === 'win32') {
    const ps = "$s=(Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -ErrorAction SilentlyContinue).CounterSamples; $t=@{}; foreach($x in $s){ if($x.InstanceName -match 'engtype_(\\w+)'){ $t[$Matches[1]]+=$x.CookedValue } }; $m=0; foreach($v in $t.Values){ if($v -gt $m){$m=$v} }; [int][math]::Min(100,$m)";
    execFile('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 6000, windowsHide: true }, (e, out) => { if (e) return; const v = parseInt(String(out).trim(), 10); if (Number.isFinite(v)) gpu = v; });
  }
}
function start() {
  if (started) return; started = true;
  timer = setInterval(sampleCpu, 1000); timer.unref();
  sampleGpu(); gtimer = setInterval(sampleGpu, process.platform === 'win32' ? 4000 : 2000); gtimer.unref();
}
function snapshot() { start(); return { cpu, gpu, ram: Math.round(100 * (1 - os.freemem() / os.totalmem())), cores: os.cpus().length, platform: process.platform }; }
module.exports = { start, snapshot };
