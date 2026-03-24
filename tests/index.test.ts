/**
 * Tests for paper-figure-validator.
 *
 * Uses only Node.js built-ins: assert, fs, os, path.
 * No test framework required.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  validateFigureFile,
  formatFigureValidationResult,
  FIGURE_KINDS,
  FIGURE_ROLES,
  FIGURE_PLACEMENTS,
  COLOR_POLICIES,
  type ValidateFigureInput,
} from '../src/index.js';

// ---------------------------------------------------------------------------
// Minimal valid PNG (1×1 pixel, IHDR present)
// ---------------------------------------------------------------------------
function writeFakePng(dir: string, name: string, widthPx = 2000, heightPx = 2000): string {
  const buf = Buffer.alloc(33);
  // PNG signature
  buf.writeUInt32BE(0x89504e47, 0);
  buf.writeUInt32BE(0x0d0a1a0a, 4);
  // IHDR chunk length (13 bytes)
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(widthPx, 16);
  buf.writeUInt32BE(heightPx, 20);
  const path = join(dir, name);
  writeFileSync(path, buf);
  return path;
}

function baseInput(overrides: Partial<ValidateFigureInput> = {}): ValidateFigureInput {
  return {
    path: 'fig.png',
    caption: 'A clear and self-contained caption that explains the figure fully.',
    purpose: 'Shows the convergence behavior of the algorithm.',
    kind: 'plot',
    role: 'main-object',
    placement: 'single-column',
    captionSelfContained: true,
    labelsReadableAtPrintSize: true,
    usesDecorativeElements: false,
    reproducibleFromCode: true,
    axesPresent: true,
    axesLabeled: true,
    unitsRelevant: true,
    unitsLabeled: true,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

let passed = 0;
let failed = 0;
const failures: string[] = [];

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err: any) {
    failed++;
    failures.push(`  ✗ ${name}: ${err?.message ?? err}`);
    console.log(`  ✗ ${name}: ${err?.message ?? err}`);
  }
}

const tmp = mkdtempSync(join(tmpdir(), 'pfv-test-'));

try {
  console.log('\npaper-figure-validator tests\n');

  // -- exports ---------------------------------------------------------------
  test('exports FIGURE_KINDS array', () => {
    assert.ok(Array.isArray(FIGURE_KINDS));
    assert.ok(FIGURE_KINDS.includes('plot'));
    assert.ok(FIGURE_KINDS.includes('heatmap'));
  });

  test('exports FIGURE_ROLES array', () => {
    assert.ok(Array.isArray(FIGURE_ROLES));
    assert.ok(FIGURE_ROLES.includes('main-object'));
  });

  test('exports FIGURE_PLACEMENTS array', () => {
    assert.ok(Array.isArray(FIGURE_PLACEMENTS));
    assert.ok(FIGURE_PLACEMENTS.includes('single-column'));
  });

  test('exports COLOR_POLICIES array', () => {
    assert.ok(Array.isArray(COLOR_POLICIES));
    assert.ok(COLOR_POLICIES.includes('colorblind-safe'));
  });

  // -- missing file ----------------------------------------------------------
  test('FAIL when figure file does not exist', () => {
    const result = validateFigureFile(baseInput({ path: 'nonexistent.png' }), tmp);
    assert.strictEqual(result.verdict, 'FAIL');
    assert.strictEqual(result.fileExists, false);
    const check = result.checks.find((c) => c.id === 'exists');
    assert.ok(check);
    assert.strictEqual(check.status, 'FAIL');
  });

  // -- valid PNG plot --------------------------------------------------------
  test('PASS for a well-formed PNG plot at adequate DPI', () => {
    const pngPath = writeFakePng(tmp, 'good-plot.png', 1750, 1750); // ~500 DPI at 3.5in
    const result = validateFigureFile(
      baseInput({ path: pngPath, kind: 'plot', rasterJustification: 'output from matplotlib' }),
      tmp,
    );
    // Should get at least the format and non-empty checks passing
    assert.strictEqual(result.fileExists, true);
    const formatCheck = result.checks.find((c) => c.id === 'allowed-format');
    assert.ok(formatCheck);
    assert.strictEqual(formatCheck.status, 'PASS');
  });

  // -- PDF plot (vector preferred) -------------------------------------------
  test('PASS vector format check for PDF plot', () => {
    const pdfPath = join(tmp, 'good.pdf');
    writeFileSync(pdfPath, '%PDF-1.4 mock');
    const result = validateFigureFile(baseInput({ path: pdfPath, kind: 'plot' }), tmp);
    assert.strictEqual(result.fileExists, true);
    const vectorCheck = result.checks.find((c) => c.id === 'vector-format');
    assert.ok(vectorCheck, 'vector-format check must be present for plot');
    assert.strictEqual(vectorCheck.status, 'PASS');
  });

  // -- FAIL: raster plot without justification --------------------------------
  test('FAIL vector format check for PNG plot without raster justification', () => {
    const pngPath = writeFakePng(tmp, 'raster-plot.png');
    const result = validateFigureFile(
      baseInput({ path: pngPath, kind: 'plot', rasterJustification: undefined }),
      tmp,
    );
    const vectorCheck = result.checks.find((c) => c.id === 'vector-format');
    assert.ok(vectorCheck);
    assert.strictEqual(vectorCheck.status, 'FAIL');
  });

  // -- WARN: raster plot WITH justification ----------------------------------
  test('WARN (not FAIL) vector format check for PNG plot with justification', () => {
    const pngPath = writeFakePng(tmp, 'raster-plot-justified.png');
    const result = validateFigureFile(
      baseInput({ path: pngPath, kind: 'plot', rasterJustification: 'matplotlib output only' }),
      tmp,
    );
    const vectorCheck = result.checks.find((c) => c.id === 'vector-format');
    assert.ok(vectorCheck);
    assert.strictEqual(vectorCheck.status, 'WARN');
  });

  // -- caption too short -----------------------------------------------------
  test('FAIL caption-present when caption is too short', () => {
    const pdfPath = join(tmp, 'short-cap.pdf');
    writeFileSync(pdfPath, '%PDF-1.4');
    const result = validateFigureFile(baseInput({ path: pdfPath, caption: 'Too short.' }), tmp);
    const check = result.checks.find((c) => c.id === 'caption-present');
    assert.ok(check);
    assert.strictEqual(check.status, 'FAIL');
  });

  // -- decorative elements ---------------------------------------------------
  test('FAIL decorative check when usesDecorativeElements is true', () => {
    const pdfPath = join(tmp, 'decorative.pdf');
    writeFileSync(pdfPath, '%PDF-1.4');
    const result = validateFigureFile(baseInput({ path: pdfPath, usesDecorativeElements: true }), tmp);
    const check = result.checks.find((c) => c.id === 'decorative');
    assert.ok(check);
    assert.strictEqual(check.status, 'FAIL');
  });

  // -- rainbow colormap ------------------------------------------------------
  test('FAIL colormap check when usesRainbowOrJet is true', () => {
    const pdfPath = join(tmp, 'rainbow.pdf');
    writeFileSync(pdfPath, '%PDF-1.4');
    const result = validateFigureFile(baseInput({ path: pdfPath, usesRainbowOrJet: true }), tmp);
    const check = result.checks.find((c) => c.id === 'colormap');
    assert.ok(check);
    assert.strictEqual(check.status, 'FAIL');
  });

  // -- red/green only --------------------------------------------------------
  test('FAIL red-green check when usesRedGreenOnly is true', () => {
    const pdfPath = join(tmp, 'redgreen.pdf');
    writeFileSync(pdfPath, '%PDF-1.4');
    const result = validateFigureFile(baseInput({ path: pdfPath, usesRedGreenOnly: true }), tmp);
    const check = result.checks.find((c) => c.id === 'red-green');
    assert.ok(check);
    assert.strictEqual(check.status, 'FAIL');
  });

  // -- not reproducible from code for quantitative kind ----------------------
  test('FAIL reproducibility for non-reproducible plot', () => {
    const pdfPath = join(tmp, 'nonrepro.pdf');
    writeFileSync(pdfPath, '%PDF-1.4');
    const result = validateFigureFile(
      baseInput({ path: pdfPath, kind: 'plot', reproducibleFromCode: false }),
      tmp,
    );
    const check = result.checks.find((c) => c.id === 'reproducibility');
    assert.ok(check);
    assert.strictEqual(check.status, 'FAIL');
  });

  // -- file size limit -------------------------------------------------------
  test('FAIL size-limit when file exceeds 2.5 MB', () => {
    const bigPath = join(tmp, 'big.pdf');
    writeFileSync(bigPath, Buffer.alloc(3 * 1024 * 1024, 0x20)); // 3 MB
    const result = validateFigureFile(baseInput({ path: bigPath, kind: 'photo' }), tmp);
    const check = result.checks.find((c) => c.id === 'size-limit');
    assert.ok(check);
    assert.strictEqual(check.status, 'FAIL');
  });

  // -- unsupported format ----------------------------------------------------
  test('FAIL allowed-format for unsupported extension', () => {
    const svgPath = join(tmp, 'figure.svg');
    writeFileSync(svgPath, '<svg/>');
    const result = validateFigureFile(baseInput({ path: svgPath }), tmp);
    const check = result.checks.find((c) => c.id === 'allowed-format');
    assert.ok(check);
    assert.strictEqual(check.status, 'FAIL');
  });

  // -- scale bar -------------------------------------------------------------
  test('FAIL scale-bar when required but not present', () => {
    const pdfPath = join(tmp, 'no-scalebar.pdf');
    writeFileSync(pdfPath, '%PDF-1.4');
    const result = validateFigureFile(
      baseInput({ path: pdfPath, kind: 'photo', requiresScaleBar: true, scaleBarPresent: false }),
      tmp,
    );
    const check = result.checks.find((c) => c.id === 'scale-bar');
    assert.ok(check);
    assert.strictEqual(check.status, 'FAIL');
  });

  // -- generator script not found --------------------------------------------
  test('FAIL generator-script when declared path does not exist', () => {
    const pdfPath = join(tmp, 'gen.pdf');
    writeFileSync(pdfPath, '%PDF-1.4');
    const result = validateFigureFile(
      baseInput({ path: pdfPath, generatorScriptPath: 'scripts/missing.py', reproducibleFromCode: true }),
      tmp,
    );
    const check = result.checks.find((c) => c.id === 'generator-script');
    assert.ok(check);
    assert.strictEqual(check.status, 'FAIL');
  });

  // -- generator script found ------------------------------------------------
  test('PASS generator-script when declared path exists', () => {
    const pdfPath = join(tmp, 'gen2.pdf');
    writeFileSync(pdfPath, '%PDF-1.4');
    const scriptPath = join(tmp, 'gen2.py');
    writeFileSync(scriptPath, '# generate');
    const result = validateFigureFile(
      baseInput({ path: pdfPath, generatorScriptPath: scriptPath, reproducibleFromCode: true }),
      tmp,
    );
    const check = result.checks.find((c) => c.id === 'generator-script');
    assert.ok(check);
    assert.strictEqual(check.status, 'PASS');
  });

  // -- verdict helpers -------------------------------------------------------
  test('result.ok is false when there are FAIL checks', () => {
    const result = validateFigureFile(baseInput({ path: 'missing.png' }), tmp);
    assert.strictEqual(result.ok, false);
    assert.ok(result.failures.length > 0);
  });

  // -- formatFigureValidationResult ------------------------------------------
  test('formatFigureValidationResult returns a non-empty string', () => {
    const pdfPath = join(tmp, 'fmt.pdf');
    writeFileSync(pdfPath, '%PDF-1.4');
    const result = validateFigureFile(baseInput({ path: pdfPath }), tmp);
    const report = formatFigureValidationResult(result);
    assert.ok(typeof report === 'string');
    assert.ok(report.length > 50);
    assert.ok(report.includes('Checklist'));
  });

  test('formatFigureValidationResult includes FAIL/WARN/PASS markers', () => {
    const pdfPath = join(tmp, 'fmt2.pdf');
    writeFileSync(pdfPath, '%PDF-1.4');
    const result = validateFigureFile(
      baseInput({ path: pdfPath, usesDecorativeElements: true }),
      tmp,
    );
    const report = formatFigureValidationResult(result);
    assert.ok(report.includes('✗') || report.includes('✓'));
  });

  // -- DPI check on PNG ------------------------------------------------------
  test('FAIL DPI check for low-resolution PNG plot at single-column', () => {
    // 500px wide at 3.5 inch = ~143 DPI, well below 450 DPI threshold
    const pngPath = writeFakePng(tmp, 'low-dpi.png', 500, 500);
    const result = validateFigureFile(
      baseInput({ path: pngPath, kind: 'plot', placement: 'single-column', rasterJustification: 'only raster available' }),
      tmp,
    );
    const check = result.checks.find((c) => c.id === 'dpi');
    assert.ok(check, 'dpi check must be present');
    assert.strictEqual(check.status, 'FAIL');
  });

  test('PASS DPI check for high-resolution PNG plot at single-column', () => {
    // 2000px wide at 3.5 inch = ~571 DPI, above 450 DPI threshold
    const pngPath = writeFakePng(tmp, 'hi-dpi.png', 2000, 2000);
    const result = validateFigureFile(
      baseInput({ path: pngPath, kind: 'plot', placement: 'single-column', rasterJustification: 'only raster available' }),
      tmp,
    );
    const check = result.checks.find((c) => c.id === 'dpi');
    assert.ok(check, 'dpi check must be present');
    assert.strictEqual(check.status, 'PASS');
  });

} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log('');
if (failed > 0) {
  for (const f of failures) console.log(f);
  console.log(`\n✗ ${failed} test(s) failed, ${passed} passed\n`);
  process.exit(1);
} else {
  console.log(`✓ All ${passed} tests passed\n`);
}
