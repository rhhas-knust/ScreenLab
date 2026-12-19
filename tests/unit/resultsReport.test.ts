import { describe, expect, it } from 'vitest';
import { Packer } from 'docx';
import { unzipSync, strFromU8 } from 'fflate';
import { buildResultsDocument, citation, type ResultsStudy } from '../../src/methods/resultsReport';
import { PRESETS, ROB_PRESETS } from '../../src/lib/extraction/form';
import type { PrismaCounts } from '../../src/lib/methods/prisma';

const s1: ResultsStudy = { id: 'a', seq: 1, title: 'Bias in triage advice.', authors: 'Doe, J; Roe, R', year: 2021, journal: 'J Med AI', doi: 'https://doi.org/10.1/abc' };
const s2: ResultsStudy = { id: 'b', seq: 2, title: 'Language and chatbots', authors: 'Mensah, K', year: 2023, journal: null, doi: null };
const counts = {
  databases: [{ name: 'PubMed', n: 120 }], fromSearchLog: true, registers: 0, otherSources: [], identified: 120, duplicates: 20, automation: 0, otherRemoved: 0,
  screened: 100, excludedScreening: 90, maybeUnresolved: 0, unscreened: 0, sought: 10, notRetrieved: 1, assessed: 9, awaiting: 0,
  excludedReasons: [{ reason: 'Wrong population', n: 7 }], excludedFullText: 7, included: 2, reportsOfIncluded: 2, stage2: true, gap: 0, warnings: [],
} as PrismaCounts;

async function xml(doc: ReturnType<typeof buildResultsDocument>) {
  const files = unzipSync(new Uint8Array(await Packer.toBuffer(doc)));
  return strFromU8(files['word/document.xml']);
}

describe('results pack', () => {
  it('has the flow numbers, both tables coloured by judgement, and the included studies', async () => {
    const x = await xml(buildResultsDocument({
      title: 'My review', counts, prismaPng: null,
      extractionForm: PRESETS[0].form, extraction: [{ study: s1, data: { tier: 'Tier 1', country: 'Ghana' } }, { study: s2, data: { tier: 'Tier 2' } }],
      robForm: ROB_PRESETS[0].form, rob: [{ study: s1, data: { q1: 'Yes', q2: 'No', overall: 'Low' } }],
      included: [s2, s1], date: new Date('2026-12-19'),
    }));
    expect(x).toContain('Records identified: 120 (PubMed 120)');
    expect(x).toContain('Reports assessed for eligibility: 9; excluded: 7 (Wrong population, 7)');
    expect(x).toContain('Characteristics of the 2 included studies');
    expect(x).toContain('Doe et al., 2021');
    expect(x).toContain('Ghana');
    expect(x).toContain('w:fill="15803D"'); // Yes / Low in green
    expect(x).toContain('w:fill="B91C1C"'); // No in red
    expect(x).toContain('w:orient="landscape"');
    expect(x).toContain('1. Doe, J, Roe, R. Bias in triage advice. J Med AI. 2021. doi:10.1/abc');
    expect(x.indexOf('Doe, J, Roe, R.')).toBeLessThan(x.indexOf('Mensah, K.'));
  });
  it('without extraction or appraisals it still has the flow and the study list', async () => {
    const x = await xml(buildResultsDocument({ title: 'T', counts, prismaPng: null, extractionForm: null, extraction: [], robForm: null, rob: [], included: [] }));
    expect(x).toContain('Studies included in the review: 2.');
    expect(x).toContain('No studies have been included yet.');
    expect(x).not.toContain('landscape');
  });
  it('cites in Vancouver-like style', () => {
    expect(citation(s1)).toBe('Doe, J, Roe, R. Bias in triage advice. J Med AI. 2021. doi:10.1/abc');
  });
});
