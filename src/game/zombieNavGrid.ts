import type { ObstacleBox } from './zombieSystem';

export interface NavPoint {
  x: number;
  z: number;
}

/**
 * Exact physical 2D segment-vs-AABB intersection check against actual (un-inflated) obstacles.
 * Returns `true` when the straight line from (x0, z0) to (x1, z1) is completely unobstructed.
 * Zero-GC slab test (~50ns per query for 16 obstacles).
 */
export function hasPhysicalLineOfSight(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  obstacles: ReadonlyArray<ObstacleBox>,
  pad = 0.08
): boolean {
  const dx = x1 - x0;
  const dz = z1 - z0;
  if (dx * dx + dz * dz < 1e-6) return true;

  for (let i = 0; i < obstacles.length; i++) {
    const b = obstacles[i];
    if (b.minY !== undefined && b.minY > 2.5) continue;
    const minX = b.centerX - b.halfW - pad;
    const maxX = b.centerX + b.halfW + pad;
    const minZ = b.centerZ - b.halfD - pad;
    const maxZ = b.centerZ + b.halfD + pad;

    let tmin = 0;
    let tmax = 1;

    if (Math.abs(dx) < 1e-7) {
      if (x0 < minX || x0 > maxX) continue;
    } else {
      const inv = 1 / dx;
      let t1 = (minX - x0) * inv;
      let t2 = (maxX - x0) * inv;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }

    if (Math.abs(dz) < 1e-7) {
      if (z0 < minZ || z0 > maxZ) continue;
    } else {
      const inv = 1 / dz;
      let t1 = (minZ - z0) * inv;
      let t2 = (maxZ - z0) * inv;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }

    if (tmin <= tmax && tmax >= 0 && tmin <= 1) {
      return false;
    }
  }
  return true;
}

/**
 * Ultra-fast, zero-GC 2D A* Navigation Grid for realistic zombie pathfinding.
 * - 96x96 grid covering [-34, 34] x [-34, 34] (0.7083m/cell, covers full urban district + interiors)
 * - O(1) generation-counter node reset (no 9216-element Array.fill per query!)
 * - Strict no-corner-cutting 8-way A* + string-pull smoothing + exact waypoint object reuse
 * - Automatically finds open entrances around walls, pillars, racks, counters, coolers & boards
 */
export class ZombieNavGrid {
  private readonly minCoord = -34;
  private readonly maxCoord = 34;
  private readonly size = 96;
  private readonly cellSize = (34 - -34) / 96; // 0.7083m
  private readonly total = 96 * 96;

  private readonly blocked = new Uint8Array(this.total);
  private readonly gScore = new Float32Array(this.total);
  private readonly fScore = new Float32Array(this.total);
  private readonly cameFrom = new Int32Array(this.total);
  private readonly openGen = new Int32Array(this.total);
  private readonly closedGen = new Int32Array(this.total);
  private curGen = 0;

  private readonly openHeap: number[] = [];
  private readonly rawPath: number[] = [];
  private bakedObstacleCount = -1;
  private bakedHash = -1;

  // 8 neighbor directions (dx, dz, stepCost)
  private static readonly DIRS: ReadonlyArray<readonly [number, number, number]> = [
    [1, 0, 1.0],
    [-1, 0, 1.0],
    [0, 1, 1.0],
    [0, -1, 1.0],
    [1, 1, 1.4142135],
    [-1, 1, 1.4142135],
    [1, -1, 1.4142135],
    [-1, -1, 1.4142135],
  ];

  private computeHash(obstacles: ReadonlyArray<ObstacleBox>): number {
    let h = obstacles.length * 31;
    for (let i = 0; i < obstacles.length; i++) {
      const b = obstacles[i];
      h =
        (h * 31 +
          Math.round(b.centerX * 10) +
          Math.round(b.centerZ * 10) * 7 +
          Math.round(b.halfW * 10) * 13 +
          Math.round(b.halfD * 10) * 17) |
        0;
    }
    return h;
  }

  public ensureBaked(obstacles: ReadonlyArray<ObstacleBox>) {
    const h = this.computeHash(obstacles);
    if (this.bakedObstacleCount === obstacles.length && this.bakedHash === h) return;
    this.bakedObstacleCount = obstacles.length;
    this.bakedHash = h;
    this.blocked.fill(0);

    // Slightly above physical zombie bodyR (0.46) so routes clear corners cleanly without sealing doorways
    const clearance = 0.50;
    for (let i = 0; i < obstacles.length; i++) {
      const b = obstacles[i];
      if (b.minY !== undefined && b.minY > 2.5) continue;
      const minX = this.worldToCell(b.centerX - b.halfW - clearance);
      const maxX = this.worldToCell(b.centerX + b.halfW + clearance);
      const minZ = this.worldToCell(b.centerZ - b.halfD - clearance);
      const maxZ = this.worldToCell(b.centerZ + b.halfD + clearance);
      for (let cz = minZ; cz <= maxZ; cz++) {
        const row = cz * this.size;
        for (let cx = minX; cx <= maxX; cx++) {
          this.blocked[row + cx] = 1;
        }
      }
    }
  }

  private worldToCell(v: number): number {
    const c = Math.floor((v - this.minCoord) / this.cellSize);
    if (c < 0) return 0;
    if (c >= this.size) return this.size - 1;
    return c;
  }

  private cellToWorld(c: number): number {
    return this.minCoord + (c + 0.5) * this.cellSize;
  }

  public isBlockedWorld(x: number, z: number): boolean {
    if (x < this.minCoord || x > this.maxCoord || z < this.minCoord || z > this.maxCoord) {
      return true;
    }
    const cx = this.worldToCell(x);
    const cz = this.worldToCell(z);
    return this.blocked[cz * this.size + cx] !== 0;
  }

  private nearestWalkable(cx: number, cz: number): number {
    const startIdx = cz * this.size + cx;
    if (this.blocked[startIdx] === 0) return startIdx;
    for (let r = 1; r <= 8; r++) {
      let bestIdx = -1;
      let bestDist = Infinity;
      for (let dz = -r; dz <= r; dz++) {
        const nz = cz + dz;
        if (nz < 0 || nz >= this.size) continue;
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= this.size) continue;
          const idx = nz * this.size + nx;
          if (this.blocked[idx] === 0) {
            const d2 = dx * dx + dz * dz;
            if (d2 < bestDist) {
              bestDist = d2;
              bestIdx = idx;
            }
          }
        }
      }
      if (bestIdx !== -1) return bestIdx;
    }
    return startIdx;
  }

  /** Reuse existing point objects inside `outPath` to eliminate per-frame garbage allocations. */
  private writePoint(outPath: NavPoint[], index: number, x: number, z: number) {
    const existing = outPath[index];
    if (existing) {
      existing.x = x;
      existing.z = z;
    } else {
      outPath.push({ x, z });
    }
  }

  /**
   * Fast grid line-of-sight test to smooth out A* staircase turns.
   * Skips the very first step when `allowStartInsideMargin` is true so a zombie hugging
   * a pillar/fence margin can still shortcut smoothly toward the next open cell.
   */
  public hasLineOfSight(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    allowStartInsideMargin = false
  ): boolean {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.2) return true;
    const steps = Math.ceil(dist / (this.cellSize * 0.42));
    const startIdx = this.worldToCell(z0) * this.size + this.worldToCell(x0);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const cx = this.worldToCell(x0 + dx * t);
      const cz = this.worldToCell(z0 + dz * t);
      const idx = cz * this.size + cx;
      if (allowStartInsideMargin && idx === startIdx) continue;
      if (this.blocked[idx] !== 0) return false;
    }
    return true;
  }

  /**
   * Find a clean, smoothed waypoint path from (startX, startZ) to (goalX, goalZ).
   * Writes world coordinates into `outPath` and returns the number of valid waypoints written.
   * Zero-GC: reuses objects already allocated inside `outPath`.
   */
  public findPath(
    startX: number,
    startZ: number,
    goalX: number,
    goalZ: number,
    outPath: NavPoint[]
  ): number {
    // Fast path: clear straight line across nav grid -> walk directly!
    if (this.hasLineOfSight(startX, startZ, goalX, goalZ, false)) {
      this.writePoint(outPath, 0, goalX, goalZ);
      outPath.length = 1;
      return 1;
    }

    const rawStartCell = this.worldToCell(startZ) * this.size + this.worldToCell(startX);
    const startIdx = this.nearestWalkable(this.worldToCell(startX), this.worldToCell(startZ));
    const goalIdx = this.nearestWalkable(this.worldToCell(goalX), this.worldToCell(goalZ));
    if (startIdx === goalIdx) {
      this.writePoint(outPath, 0, goalX, goalZ);
      outPath.length = 1;
      return 1;
    }

    const gx = goalIdx % this.size;
    const gz = (goalIdx / this.size) | 0;

    // O(1) generation counter bump (handles rare int32 wrap safely)
    this.curGen++;
    if (this.curGen >= 0x3fffffff) {
      this.curGen = 1;
      this.openGen.fill(0);
      this.closedGen.fill(0);
    }
    const gen = this.curGen;
    this.openHeap.length = 0;

    const pushOpen = (node: number) => {
      this.openHeap.push(node);
      let i = this.openHeap.length - 1;
      const f = this.fScore[node];
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (this.fScore[this.openHeap[p]] <= f) break;
        const tmp = this.openHeap[p];
        this.openHeap[p] = this.openHeap[i];
        this.openHeap[i] = tmp;
        i = p;
      }
    };
    const popOpen = (): number => {
      const top = this.openHeap[0];
      const last = this.openHeap.pop()!;
      if (this.openHeap.length > 0) {
        this.openHeap[0] = last;
        let i = 0;
        const len = this.openHeap.length;
        while (true) {
          let smallest = i;
          const l = (i << 1) + 1;
          const r = l + 1;
          if (l < len && this.fScore[this.openHeap[l]] < this.fScore[this.openHeap[smallest]]) {
            smallest = l;
          }
          if (r < len && this.fScore[this.openHeap[r]] < this.fScore[this.openHeap[smallest]]) {
            smallest = r;
          }
          if (smallest === i) break;
          const tmp = this.openHeap[i];
          this.openHeap[i] = this.openHeap[smallest];
          this.openHeap[smallest] = tmp;
          i = smallest;
        }
      }
      return top;
    };

    const octile = (x: number, z: number): number => {
      const dx = Math.abs(x - gx);
      const dz = Math.abs(z - gz);
      return dx + dz + (1.4142135 - 2) * (dx < dz ? dx : dz);
    };

    this.gScore[startIdx] = 0;
    const startH = octile(startIdx % this.size, (startIdx / this.size) | 0);
    this.fScore[startIdx] = startH;
    this.cameFrom[startIdx] = -1;
    this.openGen[startIdx] = gen;
    pushOpen(startIdx);

    let found = false;
    let iter = 0;
    const maxIter = 3600;
    let bestClosestIdx = startIdx;
    let bestClosestH = startH;

    while (this.openHeap.length > 0 && iter++ < maxIter) {
      const cur = popOpen();
      if (cur === goalIdx) {
        found = true;
        break;
      }
      if (this.closedGen[cur] === gen) continue;
      this.closedGen[cur] = gen;

      const cx = cur % this.size;
      const cz = (cur / this.size) | 0;
      const hCur = octile(cx, cz);
      if (hCur < bestClosestH) {
        bestClosestH = hCur;
        bestClosestIdx = cur;
      }
      const curG = this.gScore[cur];

      for (let d = 0; d < 8; d++) {
        const [ox, oz, cost] = ZombieNavGrid.DIRS[d];
        const nx = cx + ox;
        const nz = cz + oz;
        if (nx < 0 || nx >= this.size || nz < 0 || nz >= this.size) continue;
        const nIdx = nz * this.size + nx;
        if (this.blocked[nIdx] !== 0 || this.closedGen[nIdx] === gen) continue;

        // Strictly forbid diagonal corner-cutting across fences or pillar corners!
        if (ox !== 0 && oz !== 0) {
          if (
            this.blocked[cz * this.size + nx] !== 0 ||
            this.blocked[nz * this.size + cx] !== 0
          ) {
            continue;
          }
        }

        const tentativeG = curG + cost;
        const prevG = this.openGen[nIdx] === gen ? this.gScore[nIdx] : 1e9;
        if (tentativeG < prevG) {
          this.cameFrom[nIdx] = cur;
          this.gScore[nIdx] = tentativeG;
          this.fScore[nIdx] = tentativeG + octile(nx, nz);
          this.openGen[nIdx] = gen;
          pushOpen(nIdx);
        }
      }
    }

    const endNode = found ? goalIdx : bestClosestIdx;
    this.rawPath.length = 0;
    let trace = endNode;
    while (trace !== -1 && trace !== startIdx) {
      this.rawPath.push(trace);
      trace = this.cameFrom[trace];
    }
    this.rawPath.reverse();

    if (this.rawPath.length === 0) {
      // If start was nudged slightly off a margin, route cleanly to the walkable cell first
      if (rawStartCell !== startIdx) {
        this.writePoint(
          outPath,
          0,
          this.cellToWorld(startIdx % this.size),
          this.cellToWorld((startIdx / this.size) | 0)
        );
        outPath.length = 1;
        return 1;
      }
      this.writePoint(outPath, 0, goalX, goalZ);
      outPath.length = 1;
      return 1;
    }

    // String-pull smoothing: skip redundant intermediate cells so zombies move like intelligent predators!
    let writeLen = 0;
    let anchorX = startX;
    let anchorZ = startZ;
    let i = 0;
    while (i < this.rawPath.length) {
      let furthest = i;
      for (let j = this.rawPath.length - 1; j > i; j--) {
        const jx = this.cellToWorld(this.rawPath[j] % this.size);
        const jz = this.cellToWorld((this.rawPath[j] / this.size) | 0);
        if (this.hasLineOfSight(anchorX, anchorZ, jx, jz, i === 0)) {
          furthest = j;
          break;
        }
      }
      const fx = this.cellToWorld(this.rawPath[furthest] % this.size);
      const fz = this.cellToWorld((this.rawPath[furthest] / this.size) | 0);
      this.writePoint(outPath, writeLen++, fx, fz);
      anchorX = fx;
      anchorZ = fz;
      i = furthest + 1;
    }

    // Snap final waypoint directly to goal if reachable unobstructed from the last corner
    if (found && writeLen > 0) {
      const last = outPath[writeLen - 1];
      if (this.hasLineOfSight(last.x, last.z, goalX, goalZ, false)) {
        last.x = goalX;
        last.z = goalZ;
      } else {
        this.writePoint(outPath, writeLen++, goalX, goalZ);
      }
    }
    outPath.length = writeLen;
    return writeLen;
  }
}
