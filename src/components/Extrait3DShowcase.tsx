"use client";

import React, {
  Component,
  ErrorInfo,
  ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight, MoveHorizontal, RotateCcw } from "lucide-react";
import * as THREE from "three";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer, useTexture } from "@react-three/drei";
import type { ProductWithVariants } from "@/lib/supabase";
import { useTheme } from "@/context/ThemeContext";
import { formatRupiah } from "@/lib/whatsapp";
import {
  PYNEST_FALLBACK_CONFIG,
  resolvePynestShowcaseData,
  samplePineappleCapHeight,
  samplePineappleCapRadius,
} from "@/lib/extraitShowcase";

// ============================================================================
// DIMENSIONS (MATCHED 1:1 TO NATURAL-TONE PYNEST REFERENCE PHOTOGRAPH)
// ============================================================================

const R_GLASS = 1.08;
const R_INNER = 0.955;
const Y_GLASS_BOT = -1.3;
const Y_GLASS_TOP = 0.72;
const H_GLASS = Y_GLASS_TOP - Y_GLASS_BOT; // 2.02
const Y_FLOOR = -0.96; // sleek heavy crystal glass base cushion matching photo
const Y_CEIL = 0.535; // thick bevelled crystal top shoulder
const Y_LIQUID_LEVEL = 0.045; // ~66% inner fill kissing right behind foot of "P"

const Y_CAP_BOT = 0.738;
const H_CAP = 1.35;
const Y_CAP_TOP = Y_CAP_BOT + H_CAP; // 2.088
const CAP_DISP_AMP = 0.056;

const LABEL_HALF_ANGLE = THREE.MathUtils.degToRad(74);
const BOTTLE_CENTER_Y = -0.34;
const CAP_NORMAL_SCALE = new THREE.Vector2(1.22, 1.22);
const CAP_CROWN_NORMAL_SCALE = new THREE.Vector2(0.85, 0.85);

const LIQUID_SURF_Y_GLSL = /* glsl */ `
  float computeLiquidSurfY(vec3 p, float tiltX, float tiltZ, float waveAmp, float phase) {
    float nx = p.x / ${R_INNER.toFixed(3)};
    float nz = p.z / ${R_INNER.toFixed(3)};
    float rNorm = clamp(length(vec2(nx, nz)), 0.0, 1.0);
    float wave =
      sin(nx * 3.6 + phase) * waveAmp +
      cos(nz * 4.2 - phase * 1.25) * (waveAmp * 0.65);
    float capillary = 0.034 * pow(rNorm, 3.8);
    return ${Y_LIQUID_LEVEL.toFixed(3)} + nx * tiltZ + nz * tiltX + wave + capillary;
  }
`;

const BASE_TILT_X = 0.0;
const MIN_TILT_X = -0.32;
const MAX_TILT_X = 1.12; // allows tilting down to inspect the engraved ALPARFUME cap top logo
const IDLE_SPIN_SPEED = 0.14; // gentle luxury turntable drift after short initial hold
const IDLE_HOLD_SECONDS = 2.4;

// ============================================================================
// WEBGL SUPPORT CHECK & ERROR BOUNDARY
// ============================================================================

function checkWebGLSupport(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl2", { powerPreference: "default" }) ||
      canvas.getContext("webgl", { powerPreference: "default" }) ||
      canvas.getContext("experimental-webgl");
    if (!gl) return false;
    // Immediately release the temporary probe context so we do not hold extra WebGL slots
    if ("getExtension" in gl && typeof gl.getExtension === "function") {
      const loseExt = gl.getExtension("WEBGL_lose_context") as {
        loseContext?: () => void;
      } | null;
      loseExt?.loseContext?.();
    }
    return true;
  } catch {
    return false;
  }
}

interface WebGLErrorBoundaryProps {
  onError: () => void;
  children: ReactNode;
}

interface WebGLErrorBoundaryState {
  hasError: boolean;
}

class ExtraitWebGLErrorBoundary extends Component<
  WebGLErrorBoundaryProps,
  WebGLErrorBoundaryState
> {
  constructor(props: WebGLErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): WebGLErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.warn("PYNEST 3D WebGL fallback activated:", error.message, info);
    this.props.onError();
  }

  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

// ============================================================================
// PROCEDURAL GEOMETRIES FOR PYNEST BOTTLE & SCULPTED PINEAPPLE CAP
// ============================================================================

interface PynestGeometries {
  capDome: THREE.BufferGeometry;
  capTopCrown: THREE.BufferGeometry;
  capNeckCollar: THREE.BufferGeometry;
  capUndersideSeal: THREE.BufferGeometry;
  outerGlass: THREE.BufferGeometry;
  innerWall: THREE.BufferGeometry;
  glassBaseSlab: THREE.BufferGeometry;
  glassShoulderRing: THREE.BufferGeometry;
  glassShoulderCeiling: THREE.BufferGeometry;
  atomizerCollarRing: THREE.BufferGeometry;
  liquidBody: THREE.BufferGeometry;
  liquidSurface: THREE.BufferGeometry;
  dipTubeOuter: THREE.BufferGeometry;
  dipTubeCore: THREE.BufferGeometry;
  pumpStemUpper: THREE.BufferGeometry;
  pumpStemLower: THREE.BufferGeometry;
  pumpRimRing: THREE.BufferGeometry;
  labelFront: THREE.BufferGeometry;
  labelBack: THREE.BufferGeometry;
  shadowPlane: THREE.BufferGeometry;
}

const CAP_DOME_SEG_U = 144;
const CAP_DOME_SEG_V = 84;

function buildPineappleCapDomeGeometry(): THREE.BufferGeometry {
  const segU = CAP_DOME_SEG_U;
  const segV = CAP_DOME_SEG_V;
  const cols = segU + 1;
  const rows = segV + 1;
  const vertCount = cols * rows;

  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV;
    const yBase = Y_CAP_BOT + v * H_CAP;
    const rBase = samplePineappleCapRadius(v, R_GLASS);

    // Profile tangent for smooth outward normal direction
    const eps = 0.008;
    const rPrev = samplePineappleCapRadius(Math.max(0, v - eps), R_GLASS);
    const rNext = samplePineappleCapRadius(Math.min(1, v + eps), R_GLASS);
    const dy = (Math.min(1, v + eps) - Math.max(0, v - eps)) * H_CAP;
    const dr = rNext - rPrev;
    const invLen = 1 / Math.hypot(dy, dr);
    const nr = dy * invLen; // outward radial component
    const ny = -dr * invLen; // outward vertical component

    // Taper displacement softly right at bottom chamfer and very top crown seam
    const botTaper = Math.min(1, v / 0.025);
    const topTaper = Math.min(1, (1 - v) / 0.055);
    const taper = botTaper * topTaper;

    for (let iu = 0; iu <= segU; iu++) {
      // Exact periodic wrap at seam iu === segU
      const uSample = iu === segU ? 0 : iu / segU;
      const theta = uSample * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      const h = samplePineappleCapHeight(uSample, v);
      const disp = (h - 0.48) * CAP_DISP_AMP * taper;

      const r = rBase + nr * disp;
      const y = yBase + ny * disp;

      const idx = iv * cols + iu;
      positions[idx * 3] = r * sinT;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = r * cosT;

      uvs[idx * 2] = iu / segU;
      uvs[idx * 2 + 1] = v;
    }
  }

  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * cols + iu;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      // Outward CCW winding matching (+X = +u, +Y = +v, +Z = outward normal)
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geom.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();

  // Stitch vertex normals across the u=0 / u=1 seam so zero vertical line appears in 360° spin
  const normAttr = geom.attributes.normal;
  for (let iv = 0; iv <= segV; iv++) {
    const i0 = iv * cols;
    const i1 = iv * cols + segU;
    const nx = normAttr.getX(i0) + normAttr.getX(i1);
    const ny = normAttr.getY(i0) + normAttr.getY(i1);
    const nz = normAttr.getZ(i0) + normAttr.getZ(i1);
    const len = Math.hypot(nx, ny, nz) || 1;
    normAttr.setXYZ(i0, nx / len, ny / len, nz / len);
    normAttr.setXYZ(i1, nx / len, ny / len, nz / len);
  }
  normAttr.needsUpdate = true;
  return geom;
}

function buildCapTopCrownGeometry(): THREE.BufferGeometry {
  // Watertight concentric molded circular top crown matching the real PYNEST cap
  // photograph: flat satin central medallion for the inlaid ALPARFUME logo, crisp
  // recessed perimeter ring groove, raised outer collar lip, and outer ring shared
  // vertex-for-vertex with capDome's top ring (rTop, Y_CAP_TOP) — zero annular gap.
  const rTop = samplePineappleCapRadius(1.0, R_GLASS);
  const outerR = rTop;
  const ringSegs = 32;
  const radialSegs = CAP_DOME_SEG_U;
  const cols = radialSegs + 1;
  const rows = ringSegs + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices: number[] = [];

  for (let ir = 0; ir <= ringSegs; ir++) {
    const s = ir / ringSegs; // 0 center -> 1 outer shared rim on capDome
    const r = s * outerR;
    // Flat-satin inner medallion with ultra-subtle center crown, circular recessed
    // groove at s=0.838, smooth raised outer collar lip at s=0.908, then curving
    // cleanly into exact (rTop, Y_CAP_TOP) at s=1.0 to match capDome's top edge.
    const flatCrown = 0.004 * (1 - Math.min(1, s / 0.785) * Math.min(1, s / 0.785));
    const grooveMain = Math.exp(-Math.pow((s - 0.838) / 0.026, 2));
    const collarLip = Math.exp(-Math.pow((s - 0.908) / 0.03, 2));
    const rimT = THREE.MathUtils.clamp((s - 0.918) / 0.082, 0, 1);
    const rimEase = rimT * rimT * (3 - 2 * rimT);
    const yProfile =
      Y_CAP_TOP +
      0.008 +
      flatCrown -
      0.011 * grooveMain +
      0.0045 * collarLip;
    const y = ir === ringSegs ? Y_CAP_TOP : THREE.MathUtils.lerp(yProfile, Y_CAP_TOP, rimEase);

    for (let ia = 0; ia <= radialSegs; ia++) {
      // Exact same angular parameterization as buildPineappleCapDomeGeometry()
      const uSample = ia === radialSegs ? 0 : ia / radialSegs;
      const theta = uSample * Math.PI * 2;
      const x = r * Math.sin(theta);
      const z = r * Math.cos(theta);
      const idx = ir * cols + ia;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      // Right-handed planar circular UVs (+U = +X, +V = -Z, T x B = +Y = N)
      // so ALPARFUME reads right-side up when tilting forward from the front view.
      uvs[idx * 2] = 0.5 + 0.5 * (x / outerR);
      uvs[idx * 2 + 1] = 0.5 - 0.5 * (z / outerR);
    }
  }

  for (let ir = 0; ir < ringSegs; ir++) {
    for (let ia = 0; ia < radialSegs; ia++) {
      const a = ir * cols + ia;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      // At theta=0 (x=0,z=r): AC=(0,0,+dr), AB=(+r*dtheta,0,0) => AC x AB = +Y (upward outward)
      indices.push(a, c, d);
      indices.push(a, d, b);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geom.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();

  // Keep center pole smooth upward (+Y) and stitch normals across the ia=0 / radialSegs seam
  const normAttr = geom.attributes.normal;
  for (let ia = 0; ia <= radialSegs; ia++) {
    normAttr.setXYZ(ia, 0, 1, 0);
  }
  for (let ir = 1; ir <= ringSegs; ir++) {
    const i0 = ir * cols;
    const i1 = ir * cols + radialSegs;
    const nx = normAttr.getX(i0) + normAttr.getX(i1);
    const ny = normAttr.getY(i0) + normAttr.getY(i1);
    const nz = normAttr.getZ(i0) + normAttr.getZ(i1);
    const len = Math.hypot(nx, ny, nz) || 1;
    normAttr.setXYZ(i0, nx / len, ny / len, nz / len);
    normAttr.setXYZ(i1, nx / len, ny / len, nz / len);
  }
  normAttr.needsUpdate = true;
  return geom;
}

function stitchCapCrownToDomeNormals(
  capDome: THREE.BufferGeometry,
  capTopCrown: THREE.BufferGeometry
): void {
  const cols = CAP_DOME_SEG_U + 1;
  const domeTopRow = CAP_DOME_SEG_V * cols;
  const crownNorm = capTopCrown.attributes.normal;
  const domeNorm = capDome.attributes.normal;
  const crownOuterRow = crownNorm.count - cols;
  for (let i = 0; i < cols; i++) {
    const di = domeTopRow + i;
    const ci = crownOuterRow + i;
    const nx = domeNorm.getX(di) + crownNorm.getX(ci);
    const ny = domeNorm.getY(di) + crownNorm.getY(ci);
    const nz = domeNorm.getZ(di) + crownNorm.getZ(ci);
    const len = Math.hypot(nx, ny, nz) || 1;
    domeNorm.setXYZ(di, nx / len, ny / len, nz / len);
    crownNorm.setXYZ(ci, nx / len, ny / len, nz / len);
  }
  domeNorm.needsUpdate = true;
  crownNorm.needsUpdate = true;
}

const OUTER_GLASS_WALL_PROFILE: ReadonlyArray<readonly [number, number]> = [
  [Y_GLASS_BOT, 0.86],
  [Y_GLASS_BOT + 0.012, 0.955],
  [Y_GLASS_BOT + 0.042, 1.025],
  [Y_GLASS_BOT + 0.092, 1.064],
  [Y_GLASS_BOT + 0.16, R_GLASS],
  [Y_GLASS_TOP - 0.11, R_GLASS],
  [Y_GLASS_TOP - 0.052, 1.068],
  [Y_GLASS_TOP - 0.018, 1.03],
  [Y_GLASS_TOP, 0.955],
];

function sampleOuterGlassRadius(y: number): number {
  const first = OUTER_GLASS_WALL_PROFILE[0];
  const last = OUTER_GLASS_WALL_PROFILE[OUTER_GLASS_WALL_PROFILE.length - 1];
  if (y <= first[0]) return first[1];
  if (y >= last[0]) return last[1];
  for (let i = 0; i < OUTER_GLASS_WALL_PROFILE.length - 1; i++) {
    const [y0, r0] = OUTER_GLASS_WALL_PROFILE[i];
    const [y1, r1] = OUTER_GLASS_WALL_PROFILE[i + 1];
    if (y >= y0 && y <= y1) {
      const t = (y - y0) / (y1 - y0);
      return r0 + (r1 - r0) * t;
    }
  }
  return R_GLASS;
}

function buildConformingLabelGeometry(radialOffset: number): THREE.BufferGeometry {
  // Multi-row partial cylinder hugging outerGlass curvature so "50 ML / 1.7 OZ"
  // wraps flush around the lower curved chamfer instead of floating off the side edge.
  const segU = 72;
  const segV = 28;
  const cols = segU + 1;
  const rows = segV + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices: number[] = [];

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV;
    const y = Y_GLASS_BOT + v * H_GLASS;
    const r = Math.max(0.985, sampleOuterGlassRadius(y)) + radialOffset;
    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU;
      const theta = -LABEL_HALF_ANGLE + u * (LABEL_HALF_ANGLE * 2);
      const idx = iv * cols + iu;
      positions[idx * 3] = r * Math.sin(theta);
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = r * Math.cos(theta);
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * cols + iu;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      // Outward CCW winding (+X cross +Y = +Z toward front camera)
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geom.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

function buildOuterGlassGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, Y_GLASS_BOT),
    ...OUTER_GLASS_WALL_PROFILE.map(([y, r]) => new THREE.Vector2(r, y)),
    new THREE.Vector2(0.71, Y_GLASS_TOP + 0.008),
  ];
  return new THREE.LatheGeometry(pts, 72);
}

function buildInnerWallGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.84, Y_FLOOR),
    new THREE.Vector2(0.92, Y_FLOOR + 0.028),
    new THREE.Vector2(R_INNER, Y_FLOOR + 0.085),
    new THREE.Vector2(R_INNER, Y_CEIL - 0.055),
    new THREE.Vector2(0.915, Y_CEIL - 0.012),
    new THREE.Vector2(0.81, Y_CEIL),
  ];
  return new THREE.LatheGeometry(pts, 64);
}

function buildGlassBaseSlabGeometry(): THREE.BufferGeometry {
  // Heavy solid crystal glass punt / cushion visible below liquid & behind "50 ML / 1.7 OZ"
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, Y_GLASS_BOT + 0.012),
    new THREE.Vector2(0.86, Y_GLASS_BOT + 0.012),
    new THREE.Vector2(0.95, Y_GLASS_BOT + 0.025),
    new THREE.Vector2(1.015, Y_GLASS_BOT + 0.055),
    new THREE.Vector2(1.045, Y_GLASS_BOT + 0.115),
    new THREE.Vector2(1.048, Y_FLOOR + 0.045),
    new THREE.Vector2(0.955, Y_FLOOR + 0.068),
    new THREE.Vector2(0.89, Y_FLOOR + 0.01),
    new THREE.Vector2(0.65, Y_FLOOR - 0.008),
    new THREE.Vector2(0.0, Y_FLOOR + 0.018),
  ];
  return new THREE.LatheGeometry(pts, 64);
}

function buildGlassShoulderRingGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.71, Y_CEIL + 0.005),
    new THREE.Vector2(0.93, Y_CEIL + 0.005),
    new THREE.Vector2(1.045, Y_CEIL + 0.025),
    new THREE.Vector2(1.055, Y_GLASS_TOP - 0.06),
    new THREE.Vector2(1.018, Y_GLASS_TOP - 0.018),
    new THREE.Vector2(0.93, Y_GLASS_TOP - 0.005),
    new THREE.Vector2(0.7, Y_GLASS_TOP - 0.004),
  ];
  return new THREE.LatheGeometry(pts, 64);
}

function buildLiquidBodyGeometry(): THREE.BufferGeometry {
  // Taller cylinder clipped dynamically by GLSL sloshing height; margin 0.34 comfortably
  // exceeds worst-case diagonal tilt (0.14*sqrt(2) + 0.024*1.65 + 0.034 = 0.272) so the
  // cylinder wall stays sealed against liquidSurface under simultaneous fast spin & tilt.
  const maxTopY = Y_LIQUID_LEVEL + 0.34;
  const rLiq = R_INNER - 0.008;
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, Y_FLOOR + 0.024),
    new THREE.Vector2(0.76, Y_FLOOR + 0.006),
    new THREE.Vector2(0.885, Y_FLOOR + 0.025),
    new THREE.Vector2(rLiq, Y_FLOOR + 0.088),
    new THREE.Vector2(rLiq, maxTopY),
  ];
  return new THREE.LatheGeometry(pts, 64);
}

function buildLiquidSurfaceGeometry(): THREE.BufferGeometry {
  // Concentric radial meniscus disc — vertical slosh/wave/capillary height is computed
  // inside liquidSurfaceMaterial's vertex shader using the EXACT same LIQUID_SURF_Y_GLSL
  // formula as liquidFrontMaterial/liquidBackMaterial so edges stay sealed at all tilt angles.
  const rMax = R_INNER - 0.008;
  const radialSegs = 64;
  const ringSegs = 16;
  const cols = radialSegs + 1;
  const rows = ringSegs + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices: number[] = [];

  for (let ir = 0; ir <= ringSegs; ir++) {
    const frac = ir / ringSegs;
    const r = frac * rMax;

    for (let ia = 0; ia <= radialSegs; ia++) {
      const a = (ia === radialSegs ? 0 : ia / radialSegs) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const idx = ir * cols + ia;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = 0;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = x / rMax;
      uvs[idx * 2 + 1] = z / rMax;
    }
  }

  for (let ir = 0; ir < ringSegs; ir++) {
    for (let ia = 0; ia < radialSegs; ia++) {
      const a = ir * cols + ia;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geom.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

function createPynestGeometries(): PynestGeometries {
  const capDome = buildPineappleCapDomeGeometry();
  const capTopCrown = buildCapTopCrownGeometry();
  stitchCapCrownToDomeNormals(capDome, capTopCrown);
  // Slim recessed lower collar seated flush ON TOP of glass shoulder (never poking inside cavity)
  const capNeckCollar = new THREE.CylinderGeometry(
    R_GLASS * 0.704,
    R_GLASS * 0.678,
    0.036,
    64
  );
  // Bottom flange disc sealing the overhang between capDome base and recessed neck collar
  const capUndersideSeal = new THREE.CylinderGeometry(
    R_GLASS * 0.736,
    R_GLASS * 0.694,
    0.028,
    64
  );

  const outerGlass = buildOuterGlassGeometry();
  const innerWall = buildInnerWallGeometry();
  const glassBaseSlab = buildGlassBaseSlabGeometry();
  const glassShoulderRing = buildGlassShoulderRingGeometry();
  // Translucent crystal ceiling disc sealing the shoulder interior (eliminates upward-tilt donut hole)
  const glassShoulderCeiling = new THREE.CircleGeometry(0.75, 64);
  const atomizerCollarRing = new THREE.CylinderGeometry(0.18, 0.165, 0.045, 36);
  const liquidBody = buildLiquidBodyGeometry();
  const liquidSurface = buildLiquidSurfaceGeometry();

  // Curved dip tube bowing smoothly to the LEFT (-X) matching the reference photo
  const tubeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.0, 0.52, 0.0),
    new THREE.Vector3(-0.008, 0.25, 0.008),
    new THREE.Vector3(-0.072, -0.02, 0.018),
    new THREE.Vector3(-0.26, -0.36, 0.028),
    new THREE.Vector3(-0.56, -0.68, 0.036),
    new THREE.Vector3(-0.895, -0.885, 0.04),
  ]);
  const dipTubeOuter = new THREE.TubeGeometry(tubeCurve, 48, 0.041, 14, false);
  const dipTubeCore = new THREE.TubeGeometry(tubeCurve, 48, 0.019, 10, false);

  // Translucent frosted upper pump stem centered right below cap shoulder
  const pumpStemUpper = new THREE.CylinderGeometry(0.088, 0.072, 0.145, 28);
  const pumpStemLower = new THREE.CylinderGeometry(0.064, 0.048, 0.14, 24);
  const pumpRimRing = new THREE.TorusGeometry(0.082, 0.011, 10, 28);

  // Conforming curved partial cylinder for authentic front-only screen-printed typography
  const labelFront = buildConformingLabelGeometry(0.0045);
  const labelBack = buildConformingLabelGeometry(0.002);

  const shadowPlane = new THREE.PlaneGeometry(3.8, 3.8);

  return {
    capDome,
    capTopCrown,
    capNeckCollar,
    capUndersideSeal,
    outerGlass,
    innerWall,
    glassBaseSlab,
    glassShoulderRing,
    glassShoulderCeiling,
    atomizerCollarRing,
    liquidBody,
    liquidSurface,
    dipTubeOuter,
    dipTubeCore,
    pumpStemUpper,
    pumpStemLower,
    pumpRimRing,
    labelFront,
    labelBack,
    shadowPlane,
  };
}

function disposePynestGeometries(geoms: PynestGeometries): void {
  Object.values(geoms).forEach((g: THREE.BufferGeometry) => g.dispose());
}

function createShadowCausticTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const half = size / 2;
  const shadow = ctx.createRadialGradient(half, half, 14, half, half, half * 0.92);
  shadow.addColorStop(0, "rgba(38, 28, 16, 0.34)");
  shadow.addColorStop(0.45, "rgba(52, 38, 22, 0.18)");
  shadow.addColorStop(0.72, "rgba(72, 54, 30, 0.06)");
  shadow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = shadow;
  ctx.fillRect(0, 0, size, size);

  // Subtle pale champagne refraction glow in the heart of the shadow
  const caustic = ctx.createRadialGradient(
    half + 10,
    half + 4,
    2,
    half + 8,
    half + 4,
    half * 0.42
  );
  caustic.addColorStop(0, "rgba(231, 221, 181, 0.28)");
  caustic.addColorStop(0.6, "rgba(218, 200, 142, 0.08)");
  caustic.addColorStop(1, "rgba(231, 221, 181, 0)");
  ctx.fillStyle = caustic;
  ctx.fillRect(0, 0, size, size);

  return new THREE.CanvasTexture(canvas);
}

// ============================================================================
// PYNEST 3D BOTTLE MESH (CLOSED PINEAPPLE CAP + PALE CHAMPAGNE LIQUID + GLASS)
// ============================================================================

interface RotationRefs {
  targetY: React.MutableRefObject<number>;
  currentY: React.MutableRefObject<number>;
  targetX: React.MutableRefObject<number>;
  currentX: React.MutableRefObject<number>;
  velocityY: React.MutableRefObject<number>;
  velocityX: React.MutableRefObject<number>;
  isDragging: React.MutableRefObject<boolean>;
  lastInteractionAt: React.MutableRefObject<number>;
}

interface PynestBottleProps {
  rot: RotationRefs;
  isDark: boolean;
  prefersReducedMotion: boolean;
  onUserAngleChange: (isRotatedAway: boolean) => void;
  onReady?: () => void;
}

function PynestBottleModel({
  rot,
  isDark,
  prefersReducedMotion,
  onUserAngleChange,
  onReady,
}: PynestBottleProps) {
  const pivotRef = useRef<THREE.Group>(null);
  const floatRef = useRef<THREE.Group>(null);
  const shadowRef = useRef<THREE.Mesh>(null);
  const wasRotatedAwayRef = useRef(false);
  const mountTimeRef = useRef(0);
  const prevVelYRef = useRef(0);
  const prevVelXRef = useRef(0);

  useEffect(() => {
    if (!onReady) return undefined;
    const rafId = window.requestAnimationFrame(() => {
      onReady();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [onReady]);

  const sloshRef = useRef({
    tiltX: 0,
    tiltZ: 0,
    velX: 0,
    velZ: 0,
    waveAmp: 0.004,
    phase: 0,
  });

  const { viewport, gl } = useThree();

  useEffect(() => {
    gl.toneMappingExposure = isDark ? 0.96 : 0.98;
  }, [gl, isDark]);

  const [
    capAlbedo,
    capNormal,
    capRoughness,
    crownAlbedo,
    crownNormal,
    crownRoughness,
    labelTex,
  ] = useTexture([
    "/models/pynest-cap-albedo.webp",
    "/models/pynest-cap-normal.webp",
    "/models/pynest-cap-roughness.webp",
    "/models/pynest-cap-crown-albedo.webp",
    "/models/pynest-cap-crown-normal.webp",
    "/models/pynest-cap-crown-roughness.webp",
    "/models/pynest-label.png",
  ]);

  useEffect(() => {
    capAlbedo.colorSpace = THREE.SRGBColorSpace;
    capAlbedo.wrapS = THREE.RepeatWrapping;
    capAlbedo.wrapT = THREE.ClampToEdgeWrapping;
    capAlbedo.anisotropy = 8;
    capAlbedo.needsUpdate = true;

    capNormal.colorSpace = THREE.NoColorSpace;
    capNormal.wrapS = THREE.RepeatWrapping;
    capNormal.wrapT = THREE.ClampToEdgeWrapping;
    capNormal.anisotropy = 8;
    capNormal.needsUpdate = true;

    capRoughness.colorSpace = THREE.NoColorSpace;
    capRoughness.wrapS = THREE.RepeatWrapping;
    capRoughness.wrapT = THREE.ClampToEdgeWrapping;
    capRoughness.anisotropy = 4;
    capRoughness.needsUpdate = true;

    crownAlbedo.colorSpace = THREE.SRGBColorSpace;
    crownAlbedo.wrapS = THREE.ClampToEdgeWrapping;
    crownAlbedo.wrapT = THREE.ClampToEdgeWrapping;
    crownAlbedo.anisotropy = 8;
    crownAlbedo.needsUpdate = true;

    crownNormal.colorSpace = THREE.NoColorSpace;
    crownNormal.wrapS = THREE.ClampToEdgeWrapping;
    crownNormal.wrapT = THREE.ClampToEdgeWrapping;
    crownNormal.anisotropy = 8;
    crownNormal.needsUpdate = true;

    crownRoughness.colorSpace = THREE.NoColorSpace;
    crownRoughness.wrapS = THREE.ClampToEdgeWrapping;
    crownRoughness.wrapT = THREE.ClampToEdgeWrapping;
    crownRoughness.anisotropy = 4;
    crownRoughness.needsUpdate = true;

    labelTex.colorSpace = THREE.SRGBColorSpace;
    labelTex.wrapS = THREE.ClampToEdgeWrapping;
    labelTex.wrapT = THREE.ClampToEdgeWrapping;
    labelTex.anisotropy = 8;
    labelTex.needsUpdate = true;
  }, [
    capAlbedo,
    capNormal,
    capRoughness,
    crownAlbedo,
    crownNormal,
    crownRoughness,
    labelTex,
  ]);

  const geoms = useMemo(() => createPynestGeometries(), []);
  const shadowTex = useMemo(() => createShadowCausticTexture(), []);

  useEffect(() => {
    return () => {
      disposePynestGeometries(geoms);
      shadowTex?.dispose();
    };
  }, [geoms, shadowTex]);

  // Shared reactive shader uniforms updated smoothly in useFrame
  const sharedUniforms = useMemo(
    () => ({
      uTiltX: { value: 0 },
      uTiltZ: { value: 0 },
      uWaveAmp: { value: 0.003 },
      uPhase: { value: 0 },
      uIsDark: { value: isDark ? 1.0 : 0.0 },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    sharedUniforms.uIsDark.value = isDark ? 1.0 : 0.0;
  }, [isDark, sharedUniforms]);

  // Custom shader: Pale champagne-yellow liquid body (#e7ddb5) with sloshing meniscus
  const liquidFrontMaterial = useMemo(() => {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      uniforms: {
        uTiltX: sharedUniforms.uTiltX,
        uTiltZ: sharedUniforms.uTiltZ,
        uWaveAmp: sharedUniforms.uWaveAmp,
        uPhase: sharedUniforms.uPhase,
        uIsDark: sharedUniforms.uIsDark,
      },
      vertexShader: /* glsl */ `
        varying vec3 vLocalPos;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        void main() {
          vLocalPos = position;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTiltX;
        uniform float uTiltZ;
        uniform float uWaveAmp;
        uniform float uPhase;
        uniform float uIsDark;
        varying vec3 vLocalPos;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;

        ${LIQUID_SURF_Y_GLSL}

        void main() {
          float surfY = computeLiquidSurfY(vLocalPos, uTiltX, uTiltZ, uWaveAmp, uPhase);

          float distToSurf = vLocalPos.y - surfY;
          if (distToSurf > 0.014) discard;
          float clipAlpha = 1.0 - smoothstep(-0.008, 0.012, distToSurf);

          vec3 N = normalize(vWorldNormal);
          vec3 V = normalize(vViewDir);
          float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
          float edgeThick = pow(1.0 - ndotv, 1.85);

          // Exact natural pale champagne-yellow palette sampled from reference photo (#e7ddb5)
          vec3 coreChampagne = vec3(0.930, 0.898, 0.742);   // #ede5bd luminous pale champagne center
          vec3 bodyChampagne = vec3(0.906, 0.867, 0.694);   // #e7ddb1 true median #e7ddb5
          vec3 edgeGold      = vec3(0.835, 0.788, 0.585);   // #d5c995 gentle perimeter thickness
          vec3 oliveMeniscus = vec3(0.605, 0.550, 0.310);   // crisp olive-champagne meniscus rim
          vec3 rimSheen      = vec3(0.990, 0.980, 0.918);   // delicate bright specular rim

          float depthT = smoothstep(surfY, ${(Y_FLOOR + 0.04).toFixed(3)}, vLocalPos.y);
          vec3 col = mix(coreChampagne, bodyChampagne, 0.32 + 0.40 * depthT);
          col = mix(col, edgeGold, edgeThick * 0.66);

          // Crisp double capillary meniscus line hugging the glass wall just like the photo
          float meniscusDark = exp(-pow((distToSurf + 0.013) / 0.012, 2.0));
          float meniscusBright = exp(-pow((distToSurf + 0.001) / 0.007, 2.0));
          col = mix(col, oliveMeniscus, meniscusDark * 0.84);
          col = mix(col, rimSheen, meniscusBright * 0.62);

          // Soft internal bright floor bounce right above the thick crystal base
          float floorBounce = exp(-pow((vLocalPos.y - ${(Y_FLOOR + 0.045).toFixed(3)}) / 0.07, 2.0));
          col = mix(col, vec3(0.92, 0.89, 0.77), floorBounce * 0.34);

          // Subtle studio lighting left-key boost
          float keyLight = clamp(dot(N, normalize(vec3(-0.6, 0.35, 0.72))), 0.0, 1.0);
          col += vec3(0.048, 0.044, 0.028) * keyLight;

          // Clear enough in the center for the curved dip tube & reversed back print to read vividly
          float baseAlpha = mix(0.46, 0.64, uIsDark);
          float alpha = (baseAlpha + 0.24 * edgeThick + 0.05 * depthT + 0.34 * meniscusDark) * clipAlpha;
          alpha = clamp(alpha, 0.0, 0.92);

          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
  }, [sharedUniforms]);

  // Custom shader: Rear inner liquid face for realistic volumetric champagne depth
  const liquidBackMaterial = useMemo(() => {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      uniforms: {
        uTiltX: sharedUniforms.uTiltX,
        uTiltZ: sharedUniforms.uTiltZ,
        uWaveAmp: sharedUniforms.uWaveAmp,
        uPhase: sharedUniforms.uPhase,
        uIsDark: sharedUniforms.uIsDark,
      },
      vertexShader: /* glsl */ `
        varying vec3 vLocalPos;
        void main() {
          vLocalPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTiltX;
        uniform float uTiltZ;
        uniform float uWaveAmp;
        uniform float uPhase;
        uniform float uIsDark;
        varying vec3 vLocalPos;

        ${LIQUID_SURF_Y_GLSL}

        void main() {
          float surfY = computeLiquidSurfY(vLocalPos, uTiltX, uTiltZ, uWaveAmp, uPhase);
          if (vLocalPos.y > surfY + 0.012) discard;
          float clipAlpha = 1.0 - smoothstep(-0.01, 0.01, vLocalPos.y - surfY);
          float meniscusBack = exp(-pow((vLocalPos.y - surfY + 0.011) / 0.016, 2.0));
          vec3 col = mix(vec3(0.895, 0.855, 0.695), vec3(0.67, 0.61, 0.39), meniscusBack * 0.62);
          float a = mix(0.28, 0.36, uIsDark) + meniscusBack * 0.25;
          gl_FragColor = vec4(col, a * clipAlpha);
        }
      `,
    });
  }, [sharedUniforms]);

  // Custom shader: 3D elliptical liquid top surface disc (meniscus + olive-gold perimeter ring)
  // Shares exact LIQUID_SURF_Y_GLSL height equation with front/back cylinder walls (zero edge gap).
  const liquidSurfaceMaterial = useMemo(() => {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTiltX: sharedUniforms.uTiltX,
        uTiltZ: sharedUniforms.uTiltZ,
        uWaveAmp: sharedUniforms.uWaveAmp,
        uPhase: sharedUniforms.uPhase,
        uIsDark: sharedUniforms.uIsDark,
      },
      vertexShader: /* glsl */ `
        uniform float uTiltX;
        uniform float uTiltZ;
        uniform float uWaveAmp;
        uniform float uPhase;
        varying vec2 vRadialUv;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;

        ${LIQUID_SURF_Y_GLSL}

        void main() {
          vRadialUv = uv;
          vec3 p = position;
          p.y = computeLiquidSurfY(p, uTiltX, uTiltZ, uWaveAmp, uPhase);
          float nx = p.x / ${R_INNER.toFixed(3)};
          float nz = p.z / ${R_INNER.toFixed(3)};
          float dWaveDx = cos(nx * 3.6 + uPhase) * uWaveAmp * 3.6 / ${R_INNER.toFixed(3)};
          float dWaveDz = -sin(nz * 4.2 - uPhase * 1.25) * (uWaveAmp * 0.65) * 4.2 / ${R_INNER.toFixed(3)};
          vec3 localN = normalize(vec3(-(uTiltZ / ${R_INNER.toFixed(3)} + dWaveDx), 1.0, -(uTiltX / ${R_INNER.toFixed(3)} + dWaveDz)));
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vWorldNormal = normalize(mat3(modelMatrix) * localN);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uPhase;
        uniform float uIsDark;
        varying vec2 vRadialUv;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;

        void main() {
          float r = clamp(length(vRadialUv), 0.0, 1.0);
          vec3 N = normalize(vWorldNormal);
          vec3 V = normalize(vViewDir);
          float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 1.6);

          // Subtle elliptical reflection across champagne surface (mirrors real photo top oval)
          vec3 centerTint = vec3(0.925, 0.895, 0.765);
          vec3 ringOlive  = vec3(0.690, 0.627, 0.420); // #b0a06b
          vec3 innerRing  = vec3(0.840, 0.796, 0.624);
          vec3 glint      = vec3(1.0, 0.99, 0.94);

          float concentric = sin(r * 16.0 - uPhase * 0.6) * 0.5 + 0.5;
          float outerBand = smoothstep(0.76, 0.97, r);
          float doubleHairline = exp(-pow((r - 0.86) / 0.045, 2.0));
          float edgeLip = exp(-pow((r - 0.965) / 0.032, 2.0));
          float softSpec = exp(-pow((vRadialUv.x + 0.25) / 0.45, 2.0)) *
                           exp(-pow((vRadialUv.y - 0.1) / 0.35, 2.0)) * 0.32;

          vec3 col = mix(centerTint, innerRing, 0.25 * concentric + 0.35 * r * r);
          col = mix(col, ringOlive, outerBand * 0.58 + doubleHairline * 0.26);
          col = mix(col, glint, clamp(edgeLip * 0.65 + softSpec + fresnel * 0.22, 0.0, 0.85));

          float alpha = mix(0.42, 0.52, uIsDark) + outerBand * 0.32 + edgeLip * 0.20 + fresnel * 0.14;
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.90));
        }
      `,
    });
  }, [sharedUniforms]);

  // Custom shader: Heavy thick crystal-clear outer glass cylinder with refractive vertical edge bands
  const outerGlassMaterial = useMemo(() => {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      uniforms: {
        uIsDark: sharedUniforms.uIsDark,
      },
      vertexShader: /* glsl */ `
        varying vec3 vLocalPos;
        varying vec3 vLocalNormal;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        void main() {
          vLocalPos = position;
          vLocalNormal = normalize(normal);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uIsDark;
        varying vec3 vLocalPos;
        varying vec3 vLocalNormal;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;

        void main() {
          vec3 N = normalize(vWorldNormal);
          vec3 LN = normalize(vLocalNormal);
          vec3 V = normalize(vViewDir);
          float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
          float viewRight = dot(N, normalize(cross(vec3(0.0, 1.0, 0.0), V)));

          // Authentic thick-walled glass silhouette bands (double dark/silver contour on left & right)
          // Use local normal for face classification so bands stay on cylinder walls at deep tilt!
          float outerRim = pow(1.0 - ndotv, 4.2);
          float wallBand = exp(-pow((ndotv - 0.30) / 0.085, 2.0));
          float innerWallLine = exp(-pow((ndotv - 0.44) / 0.032, 2.0));
          float sideMask = smoothstep(0.68, 0.28, abs(LN.y));

          // Vertical studio softbox specular strips (stay locked in camera/studio space as bottle rotates 360°!)
          float specLeft  = exp(-pow((viewRight + 0.72) / 0.085, 2.0)) * sideMask;
          float specLeft2 = exp(-pow((viewRight + 0.48) / 0.038, 2.0)) * sideMask;
          float specRight = exp(-pow((viewRight - 0.78) / 0.075, 2.0)) * sideMask;

          // Headspace gentle luminance (keeps upper clear glass sparkling & ensures dark espresso PYNEST reads well in dark mode!)
          float isHeadspace = smoothstep(${(Y_LIQUID_LEVEL - 0.04).toFixed(3)}, ${(Y_LIQUID_LEVEL + 0.14).toFixed(3)}, vLocalPos.y) *
                              smoothstep(${(Y_GLASS_TOP + 0.02).toFixed(3)}, ${(Y_CEIL - 0.02).toFixed(3)}, vLocalPos.y);

          // Crisp horizontal shoulder bevel glare & bottom base bevel refraction
          float shoulderBand = exp(-pow((vLocalPos.y - ${(Y_GLASS_TOP - 0.045).toFixed(3)}) / 0.036, 2.0)) * sideMask;
          float shoulderDark = exp(-pow((vLocalPos.y - ${(Y_CEIL + 0.032).toFixed(3)}) / 0.022, 2.0));
          float baseDark     = exp(-pow((vLocalPos.y - ${(Y_GLASS_BOT + 0.06).toFixed(3)}) / 0.035, 2.0));
          float baseBright   = exp(-pow((vLocalPos.y - ${(Y_GLASS_BOT + 0.125).toFixed(3)}) / 0.026, 2.0)) * sideMask;

          // Top flat glass plane subtle crystal reflection (clear when inspecting from above)
          float isTopFlat = smoothstep(0.65, 0.92, LN.y);
          float topFresnel = pow(1.0 - ndotv, 1.8) * isTopFlat;

          // Natural neutral-taupe crystal glass color matching #d3cfcc in photo
          vec3 lightGlassDark = vec3(0.36, 0.35, 0.33);
          vec3 darkGlassEdge  = vec3(0.86, 0.84, 0.79);
          vec3 edgeTint = mix(lightGlassDark, darkGlassEdge, uIsDark * 0.72);

          vec3 glassNeutral = mix(vec3(0.84, 0.83, 0.81), vec3(0.92, 0.90, 0.85), uIsDark);
          vec3 whiteGlint = vec3(1.0, 0.995, 0.985);

          vec3 col = glassNeutral;
          col = mix(col, edgeTint, clamp((outerRim * 0.75 + wallBand * 0.42 + innerWallLine * 0.55) * sideMask, 0.0, 0.85));
          col = mix(col, mix(vec3(0.32, 0.30, 0.27), vec3(0.68, 0.65, 0.60), uIsDark), (shoulderDark * 0.48 + baseDark * 0.52) * sideMask);
          col = mix(col, whiteGlint, clamp(specLeft * 0.78 + specLeft2 * 0.42 + specRight * 0.62 + shoulderBand * 0.52 + baseBright * 0.46 + isTopFlat * 0.22 + topFresnel * 0.24, 0.0, 0.92));

          // Ultra-clear front center window so champagne liquid, dip tube, and back reversed text stay crystal clear
          float centerAlpha = mix(0.055, 0.085, uIsDark);
          float headspaceBoost = mix(0.06, 0.28, uIsDark) * isHeadspace;
          float edgeAlpha = (outerRim * 0.56 + wallBand * 0.24 + innerWallLine * 0.26) * sideMask;
          float specAlpha = specLeft * 0.34 + specLeft2 * 0.16 + specRight * 0.26;
          float bandAlpha = shoulderBand * 0.28 + shoulderDark * 0.22 * sideMask + baseDark * 0.28 * sideMask + baseBright * 0.22 + isTopFlat * 0.08 + topFresnel * 0.14;

          float alpha = clamp(centerAlpha + headspaceBoost + edgeAlpha + specAlpha + bandAlpha, 0.05, 0.78);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
  }, [sharedUniforms]);

  // Custom shader: Thick heavy solid crystal glass base cushion (behind "50 ML / 1.7 OZ")
  const glassBaseMaterial = useMemo(() => {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      uniforms: {
        uIsDark: sharedUniforms.uIsDark,
      },
      vertexShader: /* glsl */ `
        varying vec3 vLocalPos;
        varying vec3 vLocalNormal;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        void main() {
          vLocalPos = position;
          vLocalNormal = normalize(normal);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uIsDark;
        varying vec3 vLocalPos;
        varying vec3 vLocalNormal;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;

        void main() {
          vec3 N = normalize(vWorldNormal);
          vec3 LN = normalize(vLocalNormal);
          vec3 V = normalize(vViewDir);
          float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
          float rim = pow(1.0 - ndotv, 2.2);

          float t = clamp((vLocalPos.y - ${Y_GLASS_BOT.toFixed(3)}) / ${(Y_FLOOR - Y_GLASS_BOT + 0.07).toFixed(3)}, 0.0, 1.0);
          // Use local normal so interior floor stays transparent at deep forward tilt
          float topFace = smoothstep(0.45, 0.85, LN.y);
          float sideWall = 1.0 - topFace;

          // Crisp horizontal total-reflection bands strictly on the heavy crystal outer glass wall
          float darkBand1 = exp(-pow((t - 0.16) / 0.065, 2.0)) * sideWall;
          float silverBand = exp(-pow((t - 0.48) / 0.24, 2.0)) * sideWall;
          float floorEdge = exp(-pow((t - 0.84) / 0.065, 2.0)) * sideWall;
          float innerFloorRim = smoothstep(0.76, 0.98, length(vLocalPos.xz) / ${R_INNER.toFixed(3)}) * topFace;

          vec3 baseLight = mix(vec3(0.88, 0.865, 0.835), vec3(0.93, 0.91, 0.84), smoothstep(0.45, 0.98, t));
          vec3 darkRefract = mix(vec3(0.44, 0.42, 0.38), vec3(0.56, 0.53, 0.47), uIsDark);
          vec3 whiteHighlight = vec3(0.98, 0.975, 0.955);

          vec3 col = mix(baseLight, whiteHighlight, silverBand * 0.48);
          col = mix(col, darkRefract, clamp(darkBand1 * 0.46 + rim * sideWall * 0.48 + floorEdge * 0.34 + innerFloorRim * 0.28, 0.0, 0.74));

          // Delicate champagne refraction shimmer across crystal interior floor (never muddy!)
          float causticRipple = sin(vLocalPos.x * 9.0 + vLocalPos.z * 6.0) * cos(vLocalPos.x * 5.0 - vLocalPos.z * 10.0);
          col = mix(col, vec3(0.93, 0.90, 0.77), topFace * (0.45 + 0.22 * max(causticRipple, 0.0)));

          float sideAlpha = mix(0.32, 0.46, uIsDark) + rim * 0.26 + floorEdge * 0.20 + darkBand1 * 0.16;
          float topAlpha = mix(0.10, 0.14, uIsDark) + innerFloorRim * 0.24;
          float alpha = mix(sideAlpha, topAlpha, topFace);
          gl_FragColor = vec4(col, clamp(alpha, 0.08, 0.76));
        }
      `,
    });
  }, [sharedUniforms]);

  // Custom shader: Thick crystal glass upper shoulder slab (double horizontal rings beneath cap)
  const glassShoulderMaterial = useMemo(() => {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      uniforms: {
        uIsDark: sharedUniforms.uIsDark,
      },
      vertexShader: /* glsl */ `
        varying vec3 vLocalPos;
        varying vec3 vLocalNormal;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        void main() {
          vLocalPos = position;
          vLocalNormal = normalize(normal);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uIsDark;
        varying vec3 vLocalPos;
        varying vec3 vLocalNormal;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        void main() {
          vec3 N = normalize(vWorldNormal);
          vec3 LN = normalize(vLocalNormal);
          vec3 V = normalize(vViewDir);
          float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
          float rim = pow(1.0 - ndotv, 2.0);
          float topFace = smoothstep(0.55, 0.88, LN.y);
          float sideWall = 1.0 - topFace;
          float t = clamp((vLocalPos.y - ${Y_CEIL.toFixed(3)}) / ${(Y_GLASS_TOP - Y_CEIL).toFixed(3)}, 0.0, 1.0);
          float ringLow = exp(-pow((t - 0.16) / 0.09, 2.0)) * sideWall;
          float ringMid = exp(-pow((t - 0.52) / 0.11, 2.0)) * sideWall;
          float ringHi  = exp(-pow((t - 0.86) / 0.08, 2.0)) * sideWall;
          float topOuterRim = smoothstep(0.84, 0.99, length(vLocalPos.xz) / ${R_GLASS.toFixed(3)}) * topFace;

          vec3 col = mix(vec3(0.84, 0.825, 0.805), vec3(0.90, 0.89, 0.86), uIsDark);
          vec3 darkBand = mix(vec3(0.30, 0.28, 0.25), vec3(0.48, 0.45, 0.40), uIsDark);
          col = mix(col, darkBand, ringLow * 0.45 + ringMid * 0.52 + rim * sideWall * 0.28 + topOuterRim * 0.28);
          col = mix(col, vec3(0.99, 0.99, 0.98), ringHi * 0.65 + topOuterRim * 0.24);

          float sideAlpha = mix(0.28, 0.38, uIsDark) + ringLow * 0.18 + ringMid * 0.22 + ringHi * 0.20 + rim * 0.18;
          // Keep top annular shoulder transparent crystal so pale champagne liquid reads clearly from above
          float topAlpha = mix(0.11, 0.16, uIsDark) + topOuterRim * 0.28 + rim * 0.14;
          float alpha = mix(sideAlpha, topAlpha, topFace);
          gl_FragColor = vec4(col, clamp(alpha, 0.10, 0.72));
        }
      `,
    });
  }, [sharedUniforms]);

  // Custom shader: Hollow translucent PE dip tube (crisp twin refractive walls legible in Light & Dark)
  const dipTubeMaterial = useMemo(() => {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      uniforms: {
        uIsDark: sharedUniforms.uIsDark,
      },
      vertexShader: /* glsl */ `
        varying vec3 vLocalPos;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        void main() {
          vLocalPos = position;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uIsDark;
        varying vec3 vLocalPos;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        void main() {
          float ndotv = clamp(abs(dot(normalize(vWorldNormal), normalize(vViewDir))), 0.0, 1.0);
          float inLiquid = smoothstep(${(Y_LIQUID_LEVEL + 0.04).toFixed(3)}, ${(Y_LIQUID_LEVEL - 0.05).toFixed(3)}, vLocalPos.y);
          // Hollow capillary refraction: delicate dark outer glass rim + bright luminous inner twin wall
          float brightWall = exp(-pow((ndotv - 0.50) / 0.16, 2.0));
          float outerRefract = pow(1.0 - ndotv, 1.9);
          vec3 coreCol = mix(vec3(0.86, 0.85, 0.82), vec3(0.90, 0.87, 0.74), inLiquid);
          vec3 highlightCol = vec3(1.0, 0.996, 0.97);
          vec3 edgeLightMode = mix(vec3(0.46, 0.44, 0.41), vec3(0.56, 0.50, 0.34), inLiquid);
          vec3 edgeDarkMode = mix(vec3(0.68, 0.66, 0.60), vec3(0.72, 0.66, 0.48), inLiquid);
          vec3 edgeCol = mix(edgeLightMode, edgeDarkMode, uIsDark);

          vec3 wallCol = mix(coreCol, highlightCol, brightWall * 0.9);
          wallCol = mix(wallCol, edgeCol, outerRefract * mix(0.86, 0.60, uIsDark));
          float alpha = 0.07 + brightWall * mix(0.64, 0.58, uIsDark) + outerRefract * mix(0.62, 0.40, uIsDark);
          gl_FragColor = vec4(wallCol, clamp(alpha, 0.06, 0.84));
        }
      `,
    });
  }, [sharedUniforms]);

  useEffect(() => {
    return () => {
      liquidFrontMaterial.dispose();
      liquidBackMaterial.dispose();
      liquidSurfaceMaterial.dispose();
      outerGlassMaterial.dispose();
      glassBaseMaterial.dispose();
      glassShoulderMaterial.dispose();
      dipTubeMaterial.dispose();
    };
  }, [
    liquidFrontMaterial,
    liquidBackMaterial,
    liquidSurfaceMaterial,
    outerGlassMaterial,
    glassBaseMaterial,
    glassShoulderMaterial,
    dipTubeMaterial,
  ]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    mountTimeRef.current += dt;

    // 1. Free 360° rotational inertia + gentle idle turntable showcase
    if (!rot.isDragging.current) {
      if (Math.abs(rot.velocityY.current) > 0.0004) {
        rot.targetY.current += rot.velocityY.current * dt * 60;
        rot.velocityY.current *= Math.pow(0.935, dt * 60);
      } else {
        rot.velocityY.current = 0;
        // Start gentle showcase spin only after user is idle past hold window
        const idleElapsed =
          (performance.now() - rot.lastInteractionAt.current) / 1000;
        if (
          !prefersReducedMotion &&
          mountTimeRef.current > IDLE_HOLD_SECONDS &&
          idleElapsed > 3.2
        ) {
          rot.targetY.current += IDLE_SPIN_SPEED * dt;
        }
      }

      if (Math.abs(rot.velocityX.current) > 0.0003) {
        rot.targetX.current = THREE.MathUtils.clamp(
          rot.targetX.current + rot.velocityX.current * dt * 60,
          MIN_TILT_X,
          MAX_TILT_X
        );
        rot.velocityX.current *= Math.pow(0.88, dt * 60);
      } else {
        rot.velocityX.current = 0;
      }
    }

    const prevY = rot.currentY.current;
    const prevX = rot.currentX.current;
    const follow = 1 - Math.exp(-10.5 * dt);
    rot.currentY.current = THREE.MathUtils.lerp(prevY, rot.targetY.current, follow);
    rot.currentX.current = THREE.MathUtils.lerp(prevX, rot.targetX.current, follow);

    // Responsive scale with generous top headroom & bottom clearance above drag hint pill
    const fitScale =
      viewport.width < 4.0
        ? Math.min(0.88, Math.max(0.74, viewport.width / 4.2))
        : viewport.width < 5.8
        ? 0.94
        : 0.97;

    if (pivotRef.current) {
      pivotRef.current.rotation.y = rot.currentY.current;
      pivotRef.current.rotation.x = rot.currentX.current;
      pivotRef.current.scale.setScalar(fitScale);
    }

    const baseLiftY = 0.14;
    // Keep soft floor shadow anchored close beneath bottle across desktop & narrow mobile viewports
    if (shadowRef.current) {
      shadowRef.current.position.y =
        baseLiftY + (Y_GLASS_BOT + BOTTLE_CENTER_Y) * fitScale - 0.11;
      shadowRef.current.scale.setScalar(fitScale);
    }

    // Gentle restrained editorial float + slight upward offset clear of bottom pill
    if (floatRef.current) {
      if (prefersReducedMotion) {
        floatRef.current.position.y = baseLiftY;
      } else {
        floatRef.current.position.y =
          baseLiftY + Math.sin(mountTimeRef.current * 1.15) * 0.028;
      }
    }

    // Track whether bottle is rotated meaningfully away from front hero pose (shows Reset button)
    const wrappedY =
      THREE.MathUtils.euclideanModulo(rot.currentY.current + Math.PI, Math.PI * 2) -
      Math.PI;
    const rotatedAway =
      Math.abs(wrappedY) > 0.22 ||
      Math.abs(rot.currentX.current - BASE_TILT_X) > 0.12;
    if (rotatedAway !== wasRotatedAwayRef.current) {
      wasRotatedAwayRef.current = rotatedAway;
      onUserAngleChange(rotatedAway);
    }

    // 2. Damped spring-pendulum sloshing physics for pale champagne liquid
    const slosh = sloshRef.current;
    if (prefersReducedMotion) {
      prevVelYRef.current = 0;
      prevVelXRef.current = 0;
      slosh.velX = 0;
      slosh.velZ = 0;
      const settle = 1 - Math.exp(-12 * dt);
      slosh.tiltX = THREE.MathUtils.lerp(slosh.tiltX, 0, settle);
      slosh.tiltZ = THREE.MathUtils.lerp(slosh.tiltZ, 0, settle);
      slosh.waveAmp = 0;
    } else {
      const instVelY = (rot.currentY.current - prevY) / Math.max(dt, 0.008);
      const instVelX = (rot.currentX.current - prevX) / Math.max(dt, 0.008);
      const accelY = THREE.MathUtils.clamp(
        (instVelY - prevVelYRef.current) / Math.max(dt, 0.008),
        -18,
        18
      );
      const accelX = THREE.MathUtils.clamp(
        (instVelX - prevVelXRef.current) / Math.max(dt, 0.008),
        -18,
        18
      );
      prevVelYRef.current = instVelY;
      prevVelXRef.current = instVelX;

      const stiffness = 24.0;
      const damping = 3.6;

      // Spin & tilt gently disturb the liquid inside the cylinder.
      // Project clamped world-space gravity (Ry(-yaw) * Rx(-pitch) * (0, -1, 0)) into bottle
      // local XZ so liquid always pools toward the LOWERED side at every 0..360° yaw angle,
      // while capping static magnitude so deep top-down tilts settle inside ±0.14 cleanly.
      const clampedGravityTilt = THREE.MathUtils.clamp(
        rot.currentX.current - BASE_TILT_X,
        -0.45,
        0.45
      );
      const cosY = Math.cos(rot.currentY.current);
      const sinY = Math.sin(rot.currentY.current);
      const pitchDrive = -accelX * 0.045 + clampedGravityTilt * 5.2;
      const forceZ = -accelY * 0.018 - instVelY * 0.025 - pitchDrive * sinY;
      const forceX = pitchDrive * cosY;

      slosh.velZ += (-stiffness * slosh.tiltZ - damping * slosh.velZ + forceZ) * dt;
      slosh.velX += (-stiffness * slosh.tiltX - damping * slosh.velX + forceX) * dt;
      const nextTiltZ = slosh.tiltZ + slosh.velZ * dt;
      const nextTiltX = slosh.tiltX + slosh.velX * dt;
      if ((nextTiltZ >= 0.14 && slosh.velZ > 0) || (nextTiltZ <= -0.14 && slosh.velZ < 0)) {
        slosh.velZ = 0;
      }
      if ((nextTiltX >= 0.14 && slosh.velX > 0) || (nextTiltX <= -0.14 && slosh.velX < 0)) {
        slosh.velX = 0;
      }
      slosh.tiltZ = THREE.MathUtils.clamp(nextTiltZ, -0.14, 0.14);
      slosh.tiltX = THREE.MathUtils.clamp(nextTiltX, -0.14, 0.14);

      const energy =
        Math.abs(instVelY) * 0.008 +
        Math.abs(instVelX) * 0.014 +
        Math.hypot(slosh.velX, slosh.velZ) * 0.012;
      const targetWave = Math.min(0.024, 0.0022 + energy);
      slosh.waveAmp = THREE.MathUtils.lerp(
        slosh.waveAmp,
        targetWave,
        1 - Math.exp(-5.5 * dt)
      );
      slosh.phase += dt * (2.6 + Math.min(6.5, Math.abs(instVelY) * 1.6));
    }

    sharedUniforms.uTiltX.value = slosh.tiltX;
    sharedUniforms.uTiltZ.value = slosh.tiltZ;
    sharedUniforms.uWaveAmp.value = slosh.waveAmp;
    sharedUniforms.uPhase.value = slosh.phase;
  });

  return (
    <>
      {/* Studio procedural environment — zero external network HDR dependency */}
      <Environment resolution={256} frames={1}>
        <Lightformer
          form="rect"
          intensity={2.1}
          position={[-4.5, 3.8, 4.2]}
          scale={[4.5, 6.5, 1]}
          color="#fff7ec"
          target={[0, 0.3, 0]}
        />
        <Lightformer
          form="rect"
          intensity={1.35}
          position={[4.8, 2.2, 3.2]}
          scale={[3.2, 6.0, 1]}
          color="#f7f4ee"
          target={[0, 0.2, 0]}
        />
        <Lightformer
          form="ring"
          intensity={0.95}
          position={[0, 6.0, 0.5]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={[5.5, 5.5, 1]}
          color="#fff3e0"
        />
        <Lightformer
          form="rect"
          intensity={0.9}
          position={[0, -0.5, -5.0]}
          scale={[7, 5, 1]}
          color="#f6eed8"
          target={[0, 0, 0]}
        />
      </Environment>

      {/* Balanced natural studio lighting matching natural-tone PYNEST reference photo */}
      <ambientLight intensity={isDark ? 0.58 : 0.66} color="#fff9f1" />
      <directionalLight
        position={[-3.8, 4.6, 4.8]}
        intensity={isDark ? 1.55 : 1.45}
        color="#fff6e9"
      />
      <directionalLight
        position={[4.2, 2.4, 3.2]}
        intensity={isDark ? 0.68 : 0.56}
        color="#f5f1ea"
      />
      <directionalLight
        position={[0.6, 3.2, -4.6]}
        intensity={isDark ? 0.85 : 0.6}
        color="#f7ebd2"
      />

      {/* Soft grounded shadow + subtle pale champagne caustic beneath bottle */}
      {shadowTex && (
        <mesh
          ref={shadowRef}
          geometry={geoms.shadowPlane}
          position={[0, -1.56, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          renderOrder={0}
        >
          <meshBasicMaterial
            map={shadowTex}
            transparent
            opacity={isDark ? 0.56 : 0.78}
            depthWrite={false}
          />
        </mesh>
      )}

      <group ref={floatRef}>
        <group ref={pivotRef}>
          <group position={[0, BOTTLE_CENTER_Y, 0]}>
            {/* ============================================================
                1. CLOSED SCULPTED PINEAPPLE DOME CAP (OPAQUE, ALWAYS CLOSED)
               ============================================================ */}
            <mesh geometry={geoms.capDome}>
              <meshPhysicalMaterial
                map={capAlbedo}
                normalMap={capNormal}
                normalScale={CAP_NORMAL_SCALE}
                roughnessMap={capRoughness}
                roughness={1.0}
                metalness={0.02}
                clearcoat={0.28}
                clearcoatRoughness={0.3}
                envMapIntensity={0.68}
              />
            </mesh>

            {/* Flat-satin molded caramel top medallion with engraved ALPARFUME website logo */}
            <mesh geometry={geoms.capTopCrown}>
              <meshPhysicalMaterial
                map={crownAlbedo}
                normalMap={crownNormal}
                normalScale={CAP_CROWN_NORMAL_SCALE}
                roughnessMap={crownRoughness}
                roughness={1.0}
                metalness={0.02}
                clearcoat={0.08}
                clearcoatRoughness={0.54}
                envMapIntensity={0.44}
              />
            </mesh>

            {/* Recessed lower caramel-espresso collar seated strictly flush on top of glass shoulder */}
            <mesh geometry={geoms.capNeckCollar} position={[0, Y_GLASS_TOP + 0.018, 0]}>
              <meshStandardMaterial
                color="#7c4b20"
                roughness={0.42}
                metalness={0.03}
                envMapIntensity={0.55}
              />
            </mesh>

            {/* Solid underside flange sealing the overhang above the glass shoulder */}
            <mesh
              geometry={geoms.capUndersideSeal}
              position={[0, Y_CAP_BOT - 0.008, 0]}
            >
              <meshStandardMaterial color="#683d18" roughness={0.52} metalness={0.03} />
            </mesh>

            {/* ============================================================
                2. REVERSED FRONT PRINT PASS (SEEN THROUGH CLEAR BACK GLASS!)
                   Rendered BEFORE liquid & dip tube so rotating 180° reveals
                   authentic plain back glass showing attenuated mirrored text.
               ============================================================ */}
            <mesh geometry={geoms.labelBack} renderOrder={1}>
              <meshBasicMaterial
                map={labelTex}
                side={THREE.BackSide}
                transparent
                opacity={isDark ? 0.34 : 0.42}
                depthWrite={false}
              />
            </mesh>

            {/* ============================================================
                3. INNER GLASS CAVITY BACK WALL
               ============================================================ */}
            <mesh geometry={geoms.innerWall} renderOrder={2}>
              <meshStandardMaterial
                color={isDark ? "#dcd6c8" : "#c7c2b9"}
                roughness={0.22}
                metalness={0.0}
                side={THREE.BackSide}
                transparent
                opacity={isDark ? 0.16 : 0.14}
                depthWrite={false}
              />
            </mesh>

            {/* ============================================================
                4. LIQUID BACK HEMISPHERE (VOLUMETRIC DEPTH)
               ============================================================ */}
            <mesh
              geometry={geoms.liquidBody}
              material={liquidBackMaterial}
              renderOrder={3}
            />

            {/* ============================================================
                5. INTERNAL PUMP STEM & CURVED CLEAR DIP TUBE (CURVING LEFT)
               ============================================================ */}
            <mesh
              geometry={geoms.pumpStemUpper}
              position={[0, 0.62, 0]}
              renderOrder={4}
            >
              <meshStandardMaterial
                color="#d8d4cb"
                roughness={0.34}
                metalness={0.08}
                transparent
                opacity={0.58}
                depthWrite={false}
              />
            </mesh>
            <mesh
              geometry={geoms.pumpRimRing}
              position={[0, 0.555, 0]}
              rotation={[Math.PI / 2, 0, 0]}
              renderOrder={4}
            >
              <meshStandardMaterial
                color="#ece9e1"
                roughness={0.28}
                transparent
                opacity={0.62}
                depthWrite={false}
              />
            </mesh>
            <mesh
              geometry={geoms.pumpStemLower}
              position={[0, 0.495, 0]}
              renderOrder={4}
            >
              <meshStandardMaterial
                color="#e5e1d7"
                roughness={0.32}
                transparent
                opacity={0.5}
                depthWrite={false}
              />
            </mesh>
            <mesh
              geometry={geoms.dipTubeOuter}
              material={dipTubeMaterial}
              renderOrder={6}
            />
            <mesh geometry={geoms.dipTubeCore} renderOrder={6}>
              <meshBasicMaterial
                color="#fbf8ec"
                transparent
                opacity={0.18}
                depthWrite={false}
              />
            </mesh>

            {/* ============================================================
                6. PALE CHAMPAGNE-YELLOW PERFUME LIQUID (#e7ddb5) + MENISCUS
               ============================================================ */}
            <mesh
              geometry={geoms.liquidBody}
              material={liquidFrontMaterial}
              renderOrder={5}
            />
            <mesh
              geometry={geoms.liquidSurface}
              material={liquidSurfaceMaterial}
              renderOrder={7}
            />

            {/* ============================================================
                7. HEAVY CRYSTAL GLASS BASE CUSHION & TOP SHOULDER SLAB
               ============================================================ */}
            <mesh
              geometry={geoms.glassBaseSlab}
              material={glassBaseMaterial}
              renderOrder={8}
            />
            {/* Subtle recessed atomizer ferrule seen softly when tilting upward */}
            <mesh
              geometry={geoms.atomizerCollarRing}
              position={[0, Y_GLASS_TOP - 0.028, 0]}
              renderOrder={8}
            >
              <meshStandardMaterial
                color={isDark ? "#b8b3a8" : "#c7c3ba"}
                roughness={0.28}
                metalness={0.35}
                transparent
                opacity={0.72}
                depthWrite={false}
              />
            </mesh>
            {/* Translucent glass shoulder ceiling sealing center donut hole from below */}
            <mesh
              geometry={geoms.glassShoulderCeiling}
              position={[0, Y_CEIL + 0.015, 0]}
              rotation={[Math.PI / 2, 0, 0]}
              renderOrder={8}
            >
              <meshStandardMaterial
                color={isDark ? "#e6e0d2" : "#ece9e2"}
                roughness={0.26}
                metalness={0.04}
                transparent
                opacity={isDark ? 0.44 : 0.58}
                depthWrite={false}
              />
            </mesh>
            <mesh
              geometry={geoms.glassShoulderRing}
              material={glassShoulderMaterial}
              renderOrder={9}
            />

            {/* ============================================================
                8. OUTER CLEAR CRYSTAL GLASS CYLINDER WALL
               ============================================================ */}
            <mesh
              geometry={geoms.outerGlass}
              material={outerGlassMaterial}
              renderOrder={10}
            />

            {/* ============================================================
                9. FRONT-ONLY SCREEN-PRINTED TYPOGRAPHY (PYNEST / EXTRAIT DE PARFUME / 50 ML / 1.7 OZ)
               ============================================================ */}
            <mesh geometry={geoms.labelFront} renderOrder={11}>
              <meshBasicMaterial
                map={labelTex}
                side={THREE.FrontSide}
                transparent
                opacity={0.98}
                depthWrite={false}
              />
            </mesh>
          </group>
        </group>
      </group>
    </>
  );
}

// ============================================================================
// PHOTO FALLBACK WHEN WEBGL IS UNAVAILABLE OR TEXTURES ARE LOADING
// ============================================================================

function PynestPhotoFallback({
  images,
  alt,
}: {
  images: string[];
  alt: string;
}) {
  const imagesKey = images.join("|");
  const [failed, setFailed] = useState<string[]>([]);

  useEffect(() => {
    setFailed([]);
  }, [imagesKey]);

  const activeSrc = images.find((src) => src && !failed.includes(src));

  if (!activeSrc) {
    return (
      <div className="flex h-full w-full items-center justify-center text-xs uppercase tracking-[0.2em] text-[var(--text-muted)]">
        PYNEST · Extrait De Parfume
      </div>
    );
  }

  return (
    <div className="relative h-full w-full p-6 sm:p-10">
      <Image
        src={activeSrc}
        alt={alt}
        fill
        priority
        unoptimized
        sizes="(min-width: 1024px) 580px, 90vw"
        className="object-contain drop-shadow-[0_24px_38px_rgba(68,38,12,0.22)]"
        onError={() =>
          setFailed((prev) => (prev.includes(activeSrc) ? prev : [...prev, activeSrc]))
        }
      />
    </div>
  );
}

// ============================================================================
// REUSABLE INTERACTIVE 3D PYNEST VIEWER (USED ON PRODUCT DETAIL PAGE)
// ============================================================================

export interface Pynest3DViewerProps {
  fallbackImages?: string[];
  productName?: string;
  className?: string;
  variant?: "detail" | "editorial";
  isActive?: boolean;
}

export function Pynest3DViewer({
  fallbackImages,
  productName = "PYNEST Extrait De Parfume",
  className = "",
  variant = "detail",
  isActive = true,
}: Pynest3DViewerProps) {
  const { theme } = useTheme();
  const [domIsDark, setDomIsDark] = useState<boolean>(() => {
    if (typeof document === "undefined") return theme === "dark";
    return document.documentElement.getAttribute("data-theme") === "dark";
  });

  useEffect(() => {
    setDomIsDark(
      typeof document !== "undefined"
        ? document.documentElement.getAttribute("data-theme") === "dark"
        : theme === "dark"
    );
  }, [theme]);

  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const root = document.documentElement;
    const sync = () => setDomIsDark(root.getAttribute("data-theme") === "dark");
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  const isDark = domIsDark;

  const [canRenderWebGL, setCanRenderWebGL] = useState<boolean | null>(null);
  const [isSceneReady, setIsSceneReady] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [isRotatedAway, setIsRotatedAway] = useState(false);
  const [isDraggingUI, setIsDraggingUI] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const contextLostCleanupRef = useRef<(() => void) | null>(null);
  const targetYRef = useRef(0);
  const currentYRef = useRef(0);
  const targetXRef = useRef(BASE_TILT_X);
  const currentXRef = useRef(BASE_TILT_X);
  const velocityYRef = useRef(0);
  const velocityXRef = useRef(0);
  const isDraggingRef = useRef(false);
  const lastInteractionAtRef = useRef(0);

  const dragStateRef = useRef<{
    pointerId: number;
    pointerType: string;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    lastTime: number;
    axisLocked: "rotate" | "scroll" | null;
  } | null>(null);

  const resolvedFallbackImages = useMemo(
    () =>
      Array.from(
        new Set([
          ...(fallbackImages ?? []).filter(Boolean),
          PYNEST_FALLBACK_CONFIG.fallbackImage,
        ])
      ),
    [fallbackImages]
  );

  useEffect(() => {
    setCanRenderWebGL(checkWebGLSupport());

    if (typeof window !== "undefined" && window.matchMedia) {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      setPrefersReducedMotion(mq.matches);
      const onChange = (event: MediaQueryListEvent) =>
        setPrefersReducedMotion(event.matches);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    return undefined;
  }, []);

  const rotRefs = useMemo<RotationRefs>(
    () => ({
      targetY: targetYRef,
      currentY: currentYRef,
      targetX: targetXRef,
      currentX: currentXRef,
      velocityY: velocityYRef,
      velocityX: velocityXRef,
      isDragging: isDraggingRef,
      lastInteractionAt: lastInteractionAtRef,
    }),
    []
  );

  useEffect(() => {
    if (!isActive) {
      dragStateRef.current = null;
      isDraggingRef.current = false;
      setIsDraggingUI(false);
    }
  }, [isActive]);

  useEffect(() => {
    return () => {
      contextLostCleanupRef.current?.();
      contextLostCleanupRef.current = null;
    };
  }, []);

  // Prevent browser vertical scroll / pull-to-refresh from canceling an active locked
  // touch rotation so mobile users can tilt downward to inspect the engraved cap logo.
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !canRenderWebGL) return undefined;
    const onTouchMove = (event: TouchEvent) => {
      if (dragStateRef.current?.axisLocked === "rotate" && event.cancelable) {
        event.preventDefault();
      }
    };
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => el.removeEventListener("touchmove", onTouchMove);
  }, [canRenderWebGL]);

  const handleSceneReady = useCallback(() => {
    setIsSceneReady(true);
  }, []);

  const handleWebGLFallback = useCallback(() => {
    setIsSceneReady(false);
    setCanRenderWebGL(false);
  }, []);

  const handleResetView = useCallback(() => {
    velocityYRef.current = 0;
    velocityXRef.current = 0;
    const twoPi = Math.PI * 2;
    const nearestFront = Math.round(currentYRef.current / twoPi) * twoPi;
    targetYRef.current = nearestFront;
    targetXRef.current = BASE_TILT_X;
    lastInteractionAtRef.current = performance.now();
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (dragStateRef.current !== null) return;
    if ((e.target as HTMLElement | null)?.closest("button")) return;

    velocityYRef.current = 0;
    velocityXRef.current = 0;
    lastInteractionAtRef.current = performance.now();

    dragStateRef.current = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      lastTime: performance.now(),
      axisLocked: e.pointerType === "mouse" ? "rotate" : null,
    };

    if (e.pointerType === "mouse") {
      isDraggingRef.current = true;
      setIsDraggingUI(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore pointer capture errors
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const totalDx = e.clientX - drag.startX;
    const totalDy = e.clientY - drag.startY;

    if (!drag.axisLocked) {
      if (Math.abs(totalDx) < 7 && Math.abs(totalDy) < 7) return;
      if (Math.abs(totalDx) > Math.abs(totalDy) * 1.25) {
        drag.axisLocked = "rotate";
        drag.lastX = e.clientX;
        drag.lastY = e.clientY;
        drag.lastTime = performance.now();
        isDraggingRef.current = true;
        setIsDraggingUI(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
        return;
      } else {
        drag.axisLocked = "scroll";
        dragStateRef.current = null;
        isDraggingRef.current = false;
        setIsDraggingUI(false);
        return;
      }
    }

    if (drag.axisLocked !== "rotate") return;

    const now = performance.now();
    const dtMs = Math.max(8, now - drag.lastTime);
    const stepDx = e.clientX - drag.lastX;
    const stepDy = e.clientY - drag.lastY;

    const stageWidth = stageRef.current?.clientWidth || 420;
    const yawPerPx = (Math.PI * 2) / Math.max(300, stageWidth * 0.72);
    const deltaYaw = stepDx * yawPerPx;
    targetYRef.current += deltaYaw;

    const pitchPerPx = drag.pointerType === "touch" ? 0.0042 : 0.0046;
    const deltaPitch = stepDy * pitchPerPx;
    targetXRef.current = THREE.MathUtils.clamp(
      targetXRef.current + deltaPitch,
      MIN_TILT_X,
      MAX_TILT_X
    );

    const frameScale = dtMs / 16.67;
    velocityYRef.current = THREE.MathUtils.lerp(
      velocityYRef.current,
      THREE.MathUtils.clamp(deltaYaw / frameScale, -0.28, 0.28),
      0.48
    );
    velocityXRef.current = THREE.MathUtils.lerp(
      velocityXRef.current,
      THREE.MathUtils.clamp(deltaPitch / frameScale, -0.06, 0.06),
      0.35
    );

    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    drag.lastTime = now;
    lastInteractionAtRef.current = now;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const now = performance.now();
    const holdIdleMs = now - drag.lastTime;
    if (holdIdleMs > 90) {
      velocityYRef.current = 0;
      velocityXRef.current = 0;
    } else if (holdIdleMs > 35) {
      const decay = 1 - (holdIdleMs - 35) / 55;
      velocityYRef.current *= decay;
      velocityXRef.current *= decay;
    }

    if (drag.axisLocked === "rotate") {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
    }

    dragStateRef.current = null;
    isDraggingRef.current = false;
    setIsDraggingUI(false);
    lastInteractionAtRef.current = now;
  };

  const handleLostPointerCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    handlePointerUp(e);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const stepYaw = Math.PI / 8;
    const stepPitch = 0.08;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      targetYRef.current -= stepYaw;
      lastInteractionAtRef.current = performance.now();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      targetYRef.current += stepYaw;
      lastInteractionAtRef.current = performance.now();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      targetXRef.current = THREE.MathUtils.clamp(
        targetXRef.current - stepPitch,
        MIN_TILT_X,
        MAX_TILT_X
      );
      lastInteractionAtRef.current = performance.now();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      targetXRef.current = THREE.MathUtils.clamp(
        targetXRef.current + stepPitch,
        MIN_TILT_X,
        MAX_TILT_X
      );
      lastInteractionAtRef.current = performance.now();
    } else if (e.key === "r" || e.key === "R") {
      e.preventDefault();
      handleResetView();
    }
  };

  const isEditorial = variant === "editorial";
  const isInteractive = canRenderWebGL === true && isSceneReady && isActive;

  const stageBackdropStyle: React.CSSProperties = {
    background: isEditorial
      ? "var(--pynest-stage-editorial-halo)"
      : "var(--pynest-stage-halo)",
  };

  const containerClasses = isEditorial
    ? "relative mx-auto h-[440px] w-full max-w-[780px] select-none overflow-hidden rounded-[2rem] border border-brandBorder focus:outline-none focus-visible:ring-2 focus-visible:ring-brandBlack sm:h-[520px] lg:h-[600px] xl:h-[640px]"
    : "relative aspect-square w-full select-none overflow-hidden rounded-2xl border border-[var(--border)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--foreground)]";

  return (
    <div
      ref={stageRef}
      role="region"
      tabIndex={isInteractive ? 0 : undefined}
      aria-label={`Tampilan 3D botol ${productName}. Geser atau gunakan tombol panah untuk memutar 360 derajat, tekan R untuk kembali ke tampak depan.`}
      onPointerDown={isInteractive ? handlePointerDown : undefined}
      onPointerMove={isInteractive ? handlePointerMove : undefined}
      onPointerUp={isInteractive ? handlePointerUp : undefined}
      onPointerCancel={isInteractive ? handlePointerUp : undefined}
      onLostPointerCapture={isInteractive ? handleLostPointerCapture : undefined}
      onKeyDown={isInteractive ? handleKeyDown : undefined}
      className={`${containerClasses} ${
        isInteractive
          ? isDraggingUI
            ? "cursor-grabbing touch-pan-y"
            : "cursor-grab touch-pan-y"
          : ""
      } ${className}`.trim()}
      style={{
        backgroundColor: isEditorial
          ? "var(--pynest-stage-editorial-bg)"
          : "var(--pynest-stage-bg)",
      }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={stageBackdropStyle}
      />

      {(canRenderWebGL !== true || !isSceneReady) && (
        <div
          className={
            canRenderWebGL === true
              ? "pointer-events-none absolute inset-0 z-0"
              : "relative h-full w-full"
          }
        >
          <PynestPhotoFallback
            images={resolvedFallbackImages}
            alt={productName}
          />
        </div>
      )}

      {canRenderWebGL === true && (
        <ExtraitWebGLErrorBoundary onError={handleWebGLFallback}>
          <Canvas
            frameloop={isActive ? "always" : "never"}
            className={`relative z-10 transition-opacity duration-300 ${
              isSceneReady ? "opacity-100" : "opacity-0"
            }`}
            dpr={[1, 1.5]}
            camera={{ position: [0, 0.18, 8.05], fov: 33 }}
            gl={{
              antialias: true,
              alpha: true,
              powerPreference: "default",
              stencil: false,
              depth: true,
              toneMapping: THREE.ACESFilmicToneMapping,
              toneMappingExposure: isDark ? 0.96 : 0.98,
            }}
            onCreated={({ gl, camera }) => {
              camera.lookAt(0, 0.04, 0);
              contextLostCleanupRef.current?.();
              const canvasEl = gl.domElement;
              const onContextLost = (event: Event) => {
                event.preventDefault();
                handleWebGLFallback();
              };
              canvasEl.addEventListener(
                "webglcontextlost",
                onContextLost,
                false
              );
              contextLostCleanupRef.current = () => {
                canvasEl.removeEventListener(
                  "webglcontextlost",
                  onContextLost,
                  false
                );
              };
            }}
          >
            <Suspense fallback={null}>
              <PynestBottleModel
                rot={rotRefs}
                isDark={isDark}
                prefersReducedMotion={prefersReducedMotion}
                onUserAngleChange={setIsRotatedAway}
                onReady={handleSceneReady}
              />
            </Suspense>
          </Canvas>
        </ExtraitWebGLErrorBoundary>
      )}

      {/* Understated bottom drag cue & reset button (always clean, no badge clutter) */}
      {isInteractive && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3.5 z-20 flex items-center justify-center gap-3 px-4 sm:bottom-4">
          <span
            className="inline-flex items-center gap-1.5 text-[11px] font-medium tracking-wide"
            style={{ color: "var(--pynest-cue-color)" }}
          >
            <MoveHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Geser untuk putar 360°</span>
          </span>

          {isRotatedAway && (
            <button
              type="button"
              onClick={handleResetView}
              aria-label={`Reset sudut botol ${productName} ke tampak depan`}
              className="pointer-events-auto relative inline-flex min-h-8 items-center gap-1 rounded-full bg-brandBlack px-3 py-1 text-[11px] font-medium text-brandWhite transition-opacity hover:opacity-85 after:absolute after:-inset-x-1 after:-inset-y-2 after:content-['']"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>Depan</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// MAIN STANDALONE EXTRAIT DE PARFUME SHOWCASE COMPONENT (PRESERVED)
// ============================================================================

export interface Extrait3DShowcaseProps {
  products?: ProductWithVariants[];
}

export default function Extrait3DShowcase({
  products = [],
}: Extrait3DShowcaseProps) {
  const showcase = useMemo(
    () => resolvePynestShowcaseData(products),
    [products]
  );

  const noteTiers = [
    { label: "Top", notes: showcase.notesPyramid.top },
    { label: "Middle", notes: showcase.notesPyramid.middle },
    { label: "Base", notes: showcase.notesPyramid.base },
  ];

  return (
    <section
      id="extrait-3d-showcase"
      aria-labelledby="extrait-series-heading"
      className="relative overflow-hidden bg-brandWhite font-sans transition-colors duration-300"
    >
      <div className="relative mx-auto w-full max-w-[1440px] px-4 pt-8 pb-12 sm:px-6 sm:pt-10 sm:pb-16 lg:px-10 lg:pt-12 lg:pb-20">
        <header className="mb-4 text-center sm:mb-6 lg:mb-8">
          <h1
            id="extrait-series-heading"
            className="text-3xl font-bold tracking-tight text-brandBlack sm:text-4xl lg:text-5xl"
          >
            {showcase.seriesHeading}
          </h1>
        </header>

        <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,440px)] lg:gap-12 xl:gap-16">
          <div className="min-w-0">
            <Pynest3DViewer
              fallbackImages={showcase.fallbackImages}
              productName={`${showcase.name} ${showcase.seriesHeading}`}
              variant="editorial"
            />
          </div>

          <div className="mx-auto w-full max-w-xl space-y-5 lg:max-w-[440px]">
            <div>
              <p className="text-xs uppercase tracking-[0.16em] text-[var(--text-muted)]">
                {showcase.seriesHeading} · {showcase.volumeLabel}
              </p>
              <h2 className="mt-2 text-3xl font-bold tracking-tight text-brandBlack sm:text-4xl">
                {showcase.name}
              </h2>
              {showcase.subtitle && (
                <p className="mt-1 text-xs font-medium text-[var(--text-muted)]">
                  {showcase.subtitle}
                </p>
              )}
              {showcase.price !== null && (
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="font-mono text-xl font-semibold tracking-tight text-brandBlack sm:text-2xl">
                    {formatRupiah(showcase.price)}
                  </span>
                  {showcase.priceSizeMl && (
                    <span className="text-xs text-[var(--text-muted)]">
                      / {showcase.priceSizeMl} ml
                    </span>
                  )}
                </div>
              )}
            </div>

            <p className="text-sm leading-relaxed text-[var(--text-muted)]">
              {showcase.description}
            </p>

            <div className="border-t border-brandBorder pt-5">
              <p className="text-xs uppercase tracking-widest text-[var(--text-muted)]">
                Aroma Profile
              </p>
              <dl className="mt-3 divide-y divide-brandBorder">
                {noteTiers.map((tier) => (
                  <div
                    key={tier.label}
                    className="grid grid-cols-[84px_minmax(0,1fr)] items-baseline gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <dt className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                      {tier.label}
                    </dt>
                    <dd className="text-sm text-brandBlack">
                      {tier.notes.join(", ")}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="pt-1">
              <Link
                href={showcase.href}
                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-brandBlack px-6 text-sm font-semibold text-brandWhite transition-opacity hover:opacity-85 sm:w-auto"
              >
                <span>{showcase.ctaLabel}</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
