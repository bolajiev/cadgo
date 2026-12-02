export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export const IDENTITY_QUAT: Quat = [0, 0, 0, 1];

export function vecAdd(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function vecSub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function vecScale(a: Vec3, scale: number): Vec3 {
  return [a[0] * scale, a[1] * scale, a[2] * scale];
}

export function vecDot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function vecCross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function vecLength(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function vecNormalize(a: Vec3, fallback: Vec3 = [0, 0, 1]): Vec3 {
  const length = vecLength(a);
  if (length < 1e-9) return fallback;
  return [a[0] / length, a[1] / length, a[2] / length];
}

export function quatNormalize(q: Quat): Quat {
  const length = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / length, q[1] / length, q[2] / length, q[3] / length];
}

export function quatMultiply(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return quatNormalize([
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]);
}

export function quatToMatrixRows(q: Quat): [Vec3, Vec3, Vec3] {
  const [x, y, z, w] = q;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}

export function quatFromMatrixRows(rows: [Vec3, Vec3, Vec3]): Quat {
  const [[m00, m01, m02], [m10, m11, m12], [m20, m21, m22]] = rows;
  const trace = m00 + m11 + m22;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    return quatNormalize([(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s]);
  }
  if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    return quatNormalize([0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]);
  }
  if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    return quatNormalize([(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s]);
  }
  const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
  return quatNormalize([(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s]);
}

export function quatFromAxisAngle(axis: Vec3, degrees: number): Quat {
  const radians = (degrees * Math.PI) / 180;
  const unit = vecNormalize(axis);
  const sine = Math.sin(radians / 2);
  return [unit[0] * sine, unit[1] * sine, unit[2] * sine, Math.cos(radians / 2)];
}

export function quatToEulerXYZ(q: Quat): Vec3 {
  const rows = quatToMatrixRows(q);
  const r00 = rows[0][0];
  const r10 = rows[1][0];
  const r20 = rows[2][0];
  const r21 = rows[2][1];
  const r22 = rows[2][2];
  const r11 = rows[1][1];
  const r12 = rows[1][2];
  const y = Math.asin(Math.max(-1, Math.min(1, -r20)));
  const degrees = 180 / Math.PI;
  if (Math.abs(r20) < 0.999999) {
    return [Math.atan2(r21, r22) * degrees, y * degrees, Math.atan2(r10, r00) * degrees];
  }
  return [Math.atan2(-r12, r11) * degrees, y * degrees, 0];
}

export function quatRotate(q: Quat, value: Vec3): Vec3 {
  const rows = quatToMatrixRows(q);
  return [
    rows[0][0] * value[0] + rows[0][1] * value[1] + rows[0][2] * value[2],
    rows[1][0] * value[0] + rows[1][1] * value[1] + rows[1][2] * value[2],
    rows[2][0] * value[0] + rows[2][1] * value[1] + rows[2][2] * value[2],
  ];
}

function perpendicular(axis: Vec3): Vec3 {
  const helper: Vec3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return vecNormalize(vecCross(axis, helper));
}

export function quatFromUnitVectors(from: Vec3, to: Vec3): Quat {
  const a = vecNormalize(from);
  const b = vecNormalize(to);
  const dot = vecDot(a, b);
  if (dot > 0.999999) return [0, 0, 0, 1];
  if (dot < -0.999999) {
    const axis = perpendicular(a);
    return [axis[0], axis[1], axis[2], 0];
  }
  const cross = vecCross(a, b);
  return quatNormalize([cross[0], cross[1], cross[2], 1 + dot]);
}

export function quatFromBasis(xAxis: Vec3, zAxis: Vec3): Quat {
  const x = vecNormalize(xAxis);
  let z = vecSub(zAxis, vecScale(x, vecDot(zAxis, x)));
  if (vecLength(z) < 1e-7) {
    z = perpendicular(x);
  } else {
    z = vecNormalize(z);
  }
  const y = vecCross(z, x);
  return quatFromMatrixRows([
    [x[0], y[0], z[0]],
    [x[1], y[1], z[1]],
    [x[2], y[2], z[2]],
  ]);
}

export function matrixMultiply(a: [Vec3, Vec3, Vec3], b: [Vec3, Vec3, Vec3]): [Vec3, Vec3, Vec3] {
  const rows: [Vec3, Vec3, Vec3] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      rows[row][column] =
        a[row][0] * b[0][column] + a[row][1] * b[1][column] + a[row][2] * b[2][column];
    }
  }
  return rows;
}

export function matrixTranspose(a: [Vec3, Vec3, Vec3]): [Vec3, Vec3, Vec3] {
  return [
    [a[0][0], a[1][0], a[2][0]],
    [a[0][1], a[1][1], a[2][1]],
    [a[0][2], a[1][2], a[2][2]],
  ];
}

export function basisRows(xAxis: Vec3, zAxis: Vec3): [Vec3, Vec3, Vec3] {
  const x = vecNormalize(xAxis);
  const z = vecNormalize(zAxis);
  const y = vecCross(z, x);
  return [
    [x[0], y[0], z[0]],
    [x[1], y[1], z[1]],
    [x[2], y[2], z[2]],
  ];
}
