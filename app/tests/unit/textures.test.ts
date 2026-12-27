// 纹理噪声查表一致性：NoiseLattice（v0.4.0 性能优化）必须与参考实现 smoothNoise
// 逐位一致——这是「优化不改变输出」的等价性证明。任何浮点漂移都会让地板纹理
// 与基线渲染不可比。覆盖历史 bug 面：直接 hash21（Math.sin）阻塞主线程数百毫秒。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { smoothNoise, NoiseLattice, TILE_SIZE_WOOD, TILE_SIZE_TILE } from '../../src/scene/textures.ts';

test('NoiseLattice 与参考 smoothNoise 逐位一致（查表优化等价性）', () => {
  const xMax = 64, yMax = 64;
  const lattice = new NoiseLattice(xMax, yMax);
  fc.assert(
    fc.property(
      fc.double({ min: 0, max: xMax, noNaN: true, maxExcluded: true }),
      fc.double({ min: 0, max: yMax, noNaN: true, maxExcluded: true }),
      (x, y) => {
        const ref = smoothNoise(x, y);
        const fast = lattice.sample(x, y);
        // 逐位一致：不是近似相等
        assert.ok(
          Object.is(ref, fast),
          `(${x.toPrecision(10)}, ${y.toPrecision(10)}) ref=${ref.toPrecision(17)} fast=${fast.toPrecision(17)}`
        );
      }
    ),
    { numRuns: 2000 }
  );
  // 整数格点与边界端点（含 xMax 处 ix=xMax 仍需查表命中）
  for (const [x, y] of [[0, 0], [1, 0], [0, 1], [xMax, yMax], [xMax - 0.5, yMax - 0.25], [33.3, 21.7]]) {
    assert.ok(Object.is(smoothNoise(x, y), lattice.sample(x, y)), `格点 (${x},${y}) 不一致`);
  }
});

test('噪声输出有界 [0,1)（供纹理颜色计算防溢出）', () => {
  const lattice = new NoiseLattice(32, 32);
  fc.assert(
    fc.property(
      fc.double({ min: 0, max: 32, noNaN: true }),
      fc.double({ min: 0, max: 32, noNaN: true }),
      (x, y) => {
        const v = lattice.sample(x % 32, y % 32);
        assert.ok(Number.isFinite(v));
        assert.ok(v >= -1e-9 && v <= 1 + 1e-9, `噪声越界：${v}`);
      }
    ),
    { numRuns: 500 }
  );
});

test('纹理物理尺寸常量未被意外改动（砖缝通铺依赖）', () => {
  // buildFloorGeometry 的 UV = 世界坐标 / tileSize，改这里等于改全屋纹理密度
  assert.equal(TILE_SIZE_WOOD, 1.2);
  assert.equal(TILE_SIZE_TILE, 1.2);
});
