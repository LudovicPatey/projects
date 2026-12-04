// A reference's title lost the braces of its formulas on import: "$\emptyset^{(\omega)}$" became "$\emptyset^(ω)$" and
// "$\mathsf{ACA}_0$" the red "\mathsfACA_0" (live Hindman bibliography). Formulas are now kept as written, and titles already
// stored are read again from their BibTeX.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

let app; let ann; let pid;
before(async () => {
  app = await startApp(); ann = await app.signIn('0000-0002-1825-0097');
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Bib', question_html: '<p>Q</p>' })).data.id;
});
after(() => app?.stop());

test('a formula in a BibTeX title keeps its braces; the text around it loses them', async () => {
  const add = async (bibtex) => (await app.call(ann, 'GET', `/api/bib/${(await app.call(ann, 'POST', `/api/projects/${pid}/bib`, { bibtex })).data.created[0]}`)).data.title;
  assert.equal(await add('@article{a, title={Hindman\'s theorem does not code $\\emptyset^{(\\omega)}$ in {O}ne application}, year={2020}}'),
    "Hindman's theorem does not code $\\emptyset^{(\\omega)}$ in One application");
  assert.equal(await add('@article{b, title={On the strength of {R}amsey\'s theorem and $\\mathsf{ACA}_0$}, year={2001}}'),
    "On the strength of Ramsey's theorem and $\\mathsf{ACA}_0$");
  assert.equal(await add('@article{c, title={Sch\\"{o}n --- \\emph{fast}}, year={2001}}'), 'Schön — fast', 'accents and commands outside formulas as before');
});

test('titles stored before are read again from their BibTeX, once', () => {
  const php = (code) => execFileSync('php', ['-r', `require 'src/bootstrap.php'; ${code}`], { cwd: app.dir, encoding: 'utf8' });
  php(`App\\Db::run("UPDATE bib_entries SET title = 'On the strength of Ramsey''s theorem and $\\\\\\\\mathsfACA_0$' WHERE cite_key = 'b'");`);
  assert.match(php(`echo App\\Db::one("SELECT title FROM bib_entries WHERE cite_key = 'b'")['title'];`), /mathsfACA_0/);
  assert.equal(php('echo App\\Db::retitleBibFormulas();'), '1');
  assert.equal(php(`echo App\\Db::one("SELECT title FROM bib_entries WHERE cite_key = 'b'")['title'];`), "On the strength of Ramsey's theorem and $\\mathsf{ACA}_0$");
  assert.equal(php('echo App\\Db::retitleBibFormulas();'), '0', 'nothing left to change');
});
