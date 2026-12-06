# Container CPU and memory budgets

Production and private staging Compose services have explicit `cpus`,
`mem_limit`, `memswap_limit` and `pids_limit` settings. These service-level
settings apply to ordinary Docker Compose deployments. Changes take effect
when the affected containers are recreated; editing YAML alone does not
update running containers.

The initial budgets target the ordered 64-thread, 256 GB workstation. CPU
numbers are CPU-time equivalents. They do not pin containers to separate
physical cores. RAM ceilings do not reserve RAM or guarantee performance.

| Environment | Service | CPU ceiling | RAM ceiling | Process/thread ceiling |
| --- | --- | ---: | ---: | ---: |
| Production edge | Redis | 0.5 | 1 GiB | 128 |
| Production edge | API | 4 | 8 GiB | 512 |
| Production edge | Website | 2 | 4 GiB | 256 |
| Production edge | Nginx | 1 | 1 GiB | 128 |
| Production AI | Redis | 0.5 | 2 GiB | 128 |
| Production AI | AI API | 2 | 16 GiB | 512 |
| Production AI | AI worker | 12 | 96 GiB | 1,024 |
| Staging edge | PostgreSQL (standalone topology) | 1 | 4 GiB | 256 |
| Staging edge | Redis | 0.25 | 1 GiB | 128 |
| Staging edge | API | 1 | 4 GiB | 256 |
| Staging edge | Website | 1 | 2 GiB | 256 |
| Staging AI | Redis | 0.25 | 1 GiB | 128 |
| Staging AI | AI API | 2 | 8 GiB | 512 |
| Staging AI | AI worker | 6 | 64 GiB | 1,024 |

With one container per service, production totals **22 CPU equivalents and
128 GiB RAM**. The Neon-backed CPU staging override inherits the edge limits
and removes PostgreSQL, totaling **2.25 CPUs and 7 GiB RAM**. Production plus
this CPU stage totals **24.25 CPUs and 135 GiB RAM**.

Full standalone staging totals 11.5 CPUs and 84 GiB RAM. Running every listed
production and staging service once totals 33.5 CPUs and 212 GiB RAM. This is
an accounting ceiling, not approval to run both inference environments.
Additional replicas multiply their service budgets. Check actual host memory,
Docker daemon/VM memory, monitoring, backups and other processes before use.

`memswap_limit` equals `mem_limit` on every service, allowing no additional
container swap. Shared memory and tmpfs usage count toward RAM limits.
Redis is configured below its container limit: 768 MiB in each 1 GiB
container and 1,536 MiB in the production AI 2 GiB container. Its
`noeviction` policy rejects memory-growing writes at capacity and preserves
existing records. Monitor rejected writes, queue failures and memory pressure;
Redis overhead and fragmentation can still exhaust the container ceiling.

CPU/RAM quotas do not partition GPU VRAM, disk I/O or network capacity. Both
AI manifests request the GPU. Use one inference environment at a time until
GPU coexistence is independently qualified. The Standard profile, model,
resolution, steps, scoring threshold and batching settings retain their
existing values.

## Verification

With Docker Compose 2.24.4+ and a Linux cgroup v2 engine available:

```sh
docker pull node:22-trixie-slim@sha256:2117f713a417f3aff682ac8f5bc2ebbdf1beed51f36e67ab1e0fd3866b6d2d8f
docker pull redis@sha256:e7723ff73d963f5cc6d9c4643ea3d989527a402a319239054e9472a7fb9219a2
node scripts/verify-container-resources.mjs
node scripts/verify-private-redis.mjs
```

The first check renders byte-identical copies of all four manifests with
synthetic configuration and empty env files, including the Neon CPU override.
It checks every service's limits, totals and Redis headroom. An isolated
128 MiB runtime fixture verifies kernel CPU/RAM/swap/process settings. A second
fixture intentionally exceeds its RAM cap; it must be OOM-killed while the
neighboring loopback-only web fixture continues responding. The Redis test
verifies the active memory/no-eviction configuration and rejects invalid
values. Both scripts remove only their owned containers and write
source-hashed reports beneath `runtime/launch-evidence/`. CI and the repository
release gates include the resource verifier.

These local fixtures establish bounded enforcement. Workstation acceptance
still requires the actual release images under representative web traffic,
Standard inference and approved concurrency. Inspect each deployed container's
`HostConfig.NanoCpus`, `Memory`, `MemorySwap` and `PidsLimit`; observe
`docker stats`, cgroup throttling/OOM events, process counts, host memory,
latency, queue time, errors and GPU VRAM. Test recovery after a worker restart
with disposable jobs. Require no OOM/restart failures at the accepted load,
the existing quality/parity targets and measured GPU headroom before public
operation. Tune caps and repeat acceptance if the workload needs more room;
record the exact manifest, image digests and results.
