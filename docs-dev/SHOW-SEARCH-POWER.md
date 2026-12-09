# Show: per-machine search settings ("full power") and memory per search worker

## Finding
Desktop and Mac both stop at depth 2 x width 8 because the width ladder is capped by SEARCH_MAX_WIDTH (default 8). More threads (desktop 14 vs Mac 5) only make the same ladder finish sooner; they do not add candidate plans.
Measured on the box (6 worker threads, one mid-game Warfront position, 1400 ms budget):

| max width | candidate plans in the last rung | tasks scored | time used |
|---|---|---|---|
| 8 | 72 | 176 | ~194 ms |
| 16 | 156 | 598 | ~222 ms |
| 24 | 156 (no new plans: the target lists are exhausted) | 754 | ~227 ms |

So width 16 roughly doubles the plans considered for about 30 ms more, and width 24 adds nothing. Earlier A/B (same plans, colours swapped): depth 2 x width 6 beat 2 x 3 by 22-10; 2 x 10 and 2 x 16 beat it 20-12; deeper (3-4) lost.
Time left in the budget after width 16: about 1.1 s of 1.4 s. Depth is not used to fill it (it lost).

## Reply rounds (SEARCH_REPLIES), added but NOT recommended yet
SEARCH_REPLIES=N (default 1 = off) re-scores the same candidate plans against the opponent's 2nd..Nth ranked plan and averages, using spare budget, depth unchanged.
In the test position the opponent had only ONE candidate plan (it owned every datacenter), so no reply round ran. It is untested for strength. Leave it at 1 unless an A/B shows it helps.

## Settings (per machine)
| machine | SEARCH_WORKERS | SEARCH_MAX_WIDTH | SEARCH_REPLIES |
|---|---|---|---|
| Mac (Overmind in the engine) | 5 (as Atlas reports) | 8 | 1 |
| Laptop (Windows) | 12 | 8 | 1 |
| Desktop | 8 (see memory) | 16 | 1 |

Desktop commander: install-task.ps1 / run-commander.ps1 take -MaxWidth and -Replies.
Mac engine: show-on.sh takes MAX_WIDTH=.. REPLIES=.. environment variables.

## Memory per search worker (box, Node 22, measured RSS of the commander process)
- idle worker thread: about 14-15 MB
- busy worker thread (during a search): about 21 MB
- 5 workers: about +105 MB busy; 8 workers: about +170 MB; 14 workers: about +290 MB
Worker threads are a small part of the RAM problem. The big consumers are the LLM (Ollama qwen2.5:7b, several GB) and Docker.
Desktop at 96% of 15.9 GB has about 0.6 GB free: dropping 14 -> 8 workers frees only about 120 MB, so it helps a little but does not fix it.
Recommendation: Desktop SEARCH_WORKERS=8 (leaves 2+ cores for Ollama/OS, saves ~120 MB), and look at what else holds RAM (docker stats, Ollama) before the next show. Do not stop Docker or Ollama without the owner's OK.
Mac at 99%: same picture; the Mac engine's Overmind pool is small (5 workers, ~105 MB). Check Activity Monitor for the LLM / browser.

## Apply between rounds (do not restart mid-game)
### Desktop (Atlas)
    cd <repo> ; git pull --ff-only
    # refresh the commander snapshot
    git archive -o $env:TEMP\cw-show.tar HEAD engine ai shared data tools package.json
    tar -xf $env:TEMP\cw-show.tar -C <install-dir>\show\cw
    Copy-Item deploy\show\laptop\run-commander.ps1, deploy\show\laptop\install-task.ps1 <install-dir>\show\ -Force
    powershell -NoProfile -ExecutionPolicy Bypass -File <install-dir>\show\install-task.ps1 -Fighter Desktop -Base <install-dir>\show -Node (Get-Command node).Source -Workers 8 -MaxWidth 16 -Replies 1 -OllamaTask ''
    Get-Content <install-dir>\show\logs\commander.log -Tail 5      # expect "search: 8 worker threads"
    curl.exe -s http://<mac-tailscale-ip>:8080/api/health               # compute.Desktop should show width up to 16
### Laptop
    same refresh of <install-dir>\show\cw, then: install-task.ps1 -Fighter Windows -Workers 12 -MaxWidth 8
### Mac
    # new show-cw.tgz at ~/overmind/show-cw.tgz, new deploy/show/mac/show-on.sh at ~/overmind/show-on.sh
    cd ~/overmind && WORKERS=5 MAX_WIDTH=8 bash show-on.sh      # restarts the engine: only between rounds
