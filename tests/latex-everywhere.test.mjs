// Text that may hold LaTeX was shown raw in places: the files of a project's home ("ACA_0^+"), what an AI client is working on
// ("$\mathsf{HT}$"), the history of a fact, a repair's steps, the top bar,
// and (8 December 2026 audit) why a source check could not read a cited work: "$\mathsf{ACA}_0$" on the bibliography page. Every template is read here: such a text goes through
// <math-text>, or, where nothing can typeset it (a dropdown, a tooltip, a confirmation, the tab's title), through texToUnicode.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const files = [];
const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } };
walk('public/assets/js');

// Fields and functions that carry text written by people or AIs, formulas included.
const RISKY = /\.(title|subject|statement|question_title|project_title|statement_text|body_text|check|rationale|reason)\b(?!\s*\.\s*length)|\b(historyText|suggestionText|taskTitle|notationText)\(|clientStatus\([^)]*\)\.text|\bx\.what\b|\brepair\.text\b/;
const PLAIN = /\b(plainTitle|texToUnicode|plainTex)\(/;
// Titles the interface writes itself, never a formula: help articles, admin actions, groups of the interface, section names.
const OURS = [
  /^(g|a|category|article|r|neighbours\.(prev|next))\.title$/, // help articles and categories; admin action groups and actions
  /^last\.title$/, /^busy \? 'Working…' : open\.title$/, // admin actions
  /^c\.title$/, /^x\.title$/, // a fact's correction section and outline
  /^v\.title$/, // versions of the AI client
  /^b\.title$/, /^f\.title$/, // notation meanings ("Meaning 2"); front-page features
  /^initials?\(p\.title\)$/, // initials, read from texToUnicode
];
// Tooltips the interface writes itself: read receipts, statuses, badges, admin actions.
const OURS_ATTR = /^(seen|status|shown\.status|r\.d\.status|open|b|zoom)\.title\b|^st\(p\)\.title|memberCount\(p\)\.title/;
const where = (f, src, i) => `${f}:${src.slice(0, i).split('\n').length}`;

test('text that may hold LaTeX is typeset wherever it is shown', () => {
  const raw = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\{\{([^}]*)\}\}/g)) {
      const expr = m[1].trim();
      if (!RISKY.test(expr) || PLAIN.test(expr)) continue;
      const before = src.slice(Math.max(0, m.index - 400), m.index);
      const inOption = before.lastIndexOf('<option') > before.lastIndexOf('</option>');
      if (inOption || !OURS.some((r) => r.test(expr))) raw.push(`${where(f, src, m.index)} {{ ${expr} }}${inOption ? ' (a dropdown: plainTitle)' : ' (use <math-text>)'}`);
    }
  }
  assert.deepEqual(raw, []);
});

test('where nothing typesets, formulas are written in Unicode: tooltips, labels, placeholders, confirmations', () => {
  const raw = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/:(title|aria-label|placeholder)="([^"]*)"/g)) {
      const expr = m[2];
      if (!/\.(title|subject|project_title)\b/.test(expr) || PLAIN.test(expr) || OURS_ATTR.test(expr.trim())) continue;
      raw.push(`${where(f, src, m.index)} :${m[1]}="${expr}"`);
    }
    for (const m of src.matchAll(/confirm\(`([^`]*)`/g)) {
      for (const x of m[1].matchAll(/\$\{([^}]*)\}/g)) {
        if (/\.(title|subject)\b/.test(x[1]) && !PLAIN.test(x[1]) && !/^g\.title$/.test(x[1].trim())) raw.push(`${where(f, src, m.index)} confirm: \${${x[1]}}`);
      }
    }
  }
  assert.deepEqual(raw, []);
});
