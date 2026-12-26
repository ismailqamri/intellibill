/* global __dirname */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const Module = require('node:module');
// Compile the actual TSX for a React server-render check using existing frontend dependencies.
// This verifies real component output without a browser, fake API or additional dependency.
const frontend = path.resolve(__dirname, '../../frontend');
const frontendRequire = Module.createRequire(path.join(frontend, 'package.json'));
const ts = frontendRequire('typescript'), React = frontendRequire('react');
const { renderToStaticMarkup } = frontendRequire('react-dom/server');
const sourcePath = path.join(frontend, 'src/app/procurement/PurchaseRecommendations.tsx');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
const componentModule = new Module(sourcePath, module);
componentModule.filename = sourcePath;
componentModule.paths = Module._nodeModulePaths(path.dirname(sourcePath));
componentModule.require = name => name.endsWith('.css') ? {} : Module.prototype.require.call(componentModule, name);
componentModule._compile(compiled, sourcePath);
const View = componentModule.exports.default;
const row = (name, quantity, priority = 'High') => ({
    _id: name, stockObservedAt: '2026-11-30T08:00:00Z', status: 'Draft', calculation: {
        calculationVersion: 'purchase-assistant-2', productName: name, productId: 'a'.repeat(24), currentStock: 3, status: 'CALCULATED', priority, suggestedOrderQuantity: quantity,
        demandOutlook: [{ horizon: 7, totalDemand: 14 }, { horizon: 14, totalDemand: 28 }, { horizon: 30, totalDemand: 60 }],
        stockCoverage: { status: 'ESTIMATED', days: 1.5, firstShortageDay: 2 }, leadTimeDays: 3, safetyStock: 5, moq: 10, packSize: 6,
        supplier: { name: 'Test-only supplier' }, forecast: { totalDemand: 20, horizon: 10 }, explanation: 'Test fixture: positive stock gap after safety stock, MOQ and pack rounding.',
        reliability: { status: 'LIMITED_EVALUATION', observations: 28, evaluationWindows: 1, evaluationSamples: 10, mae: 2, flags: ['MISSING_DATES_NOT_ZERO_FILLED'] },
    },
});
const render = rows => renderToStaticMarkup(React.createElement(View, { rows, busy: false, canGenerate: true, onDetails() {}, onGenerate() {} }));
test('purchase list renders required buying fields, all horizons, coverage, reason and reliability', () => {
    const html = render([row('Fixture product', 24)]);
    for (const text of ['What should I purchase?', 'Current stock (snapshot)', 'Days of stock coverage', 'Supplier lead time', 'Recommended purchase quantity', 'Reason for recommendation', 'Data reliability', '7d: 14', '14d: 28', '30d: 60', 'About 1.5 days', 'Test-only supplier', 'LIMITED EVALUATION', 'MISSING_DATES_NOT_ZERO_FILLED', 'Purchase required']) assert.ok(html.includes(text), text);
    assert.match(html, /<strong>24<\/strong>/);
});
test('no-purchase and blocked rows are distinct; unknown quantities never become zero', () => {
    const no = row('Enough stock', 0, 'No reorder required');
    const blocked = row('Unknown history', null); blocked.calculation.status = 'BLOCKED'; blocked.calculation.priority = null;
    const html = render([no, blocked]); assert.match(html, /No purchase required/); assert.match(html, /Needs data/); assert.match(html, /<strong>0<\/strong>/); assert.match(html, /<strong>Unavailable<\/strong>/);
});
test('critical purchasing decisions appear first on the current page', () => {
    const html = render([row('Low-risk fixture', 12, 'Low'), row('Critical fixture', 24, 'Critical')]);
    assert.ok(html.indexOf('Critical fixture') < html.indexOf('Low-risk fixture'));
});
test('old snapshots require regeneration; no fabricated outlook, coverage or reliability', () => {
    const legacy = row('Older fixture', 24); delete legacy.calculation.calculationVersion; delete legacy.calculation.stockCoverage; delete legacy.calculation.demandOutlook; delete legacy.calculation.reliability;
    const html = render([legacy]);
    assert.match(html, /Generate a fresh run/); assert.match(html, /Regenerate older calculation/); assert.match(html, /Evaluation unavailable/); assert.match(html, /Unavailable — regenerate/); assert.doesNotMatch(html, /<strong>24<\/strong>/);
});
test('coverage lower bound is explicitly labelled rather than infinite or exact', () => {
    const enough = row('Covered fixture', 0, 'No reorder required'); enough.calculation.stockCoverage = { status: 'AT_LEAST', days: 30 };
    assert.match(render([enough]), /At least 30 days/);
});
