// The results pack (.docx): PRISMA 2020 flow diagram, characteristics of the
// included studies, the risk-of-bias table and summary, and the list of
// included studies, all from the agreed (final) answers. Editable Word tables,
// so it fits any journal's style. Loaded only when asked for.
import {
  AlignmentType, BorderStyle, Document, HeadingLevel, ImageRun, PageOrientation, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType,
} from 'docx';
import { display, studyLabel, type ExtractionData, type ExtractionForm } from '../lib/extraction/form';
import { plotColumns, robSummary, robTone, trafficLight, TONE_COLOR } from '../lib/extraction/robPlot';
import type { PrismaCounts } from '../lib/methods/prisma';

export interface ResultsStudy { id: string; seq: number; title: string | null; authors: string | null; year: number | null; journal: string | null; doi: string | null }
export interface ResultsInput {
  title: string;
  counts: PrismaCounts;
  /** PNG of the PRISMA 2020 diagram (with its width and height in px), when it could be drawn. */
  prismaPng: { data: ArrayBuffer; width: number; height: number } | null;
  extractionForm: ExtractionForm | null;
  extraction: { study: ResultsStudy; data: ExtractionData }[];
  robForm: ExtractionForm | null;
  rob: { study: ResultsStudy; data: ExtractionData }[];
  /** Studies included in the review (for the list), whether or not extracted yet. */
  included: ResultsStudy[];
  date?: Date;
}

const FONT = 'Calibri';
const thin = { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' };
const borders = { top: thin, bottom: thin, left: thin, right: thin };
const hex = (c: string) => c.replace('#', '').toUpperCase();

const p = (text: string, opts: { bold?: boolean; size?: number; italics?: boolean; color?: string; after?: number } = {}) =>
  new Paragraph({ spacing: { after: opts.after ?? 120 }, children: [new TextRun({ text, bold: opts.bold, italics: opts.italics, size: opts.size ?? 22, color: opts.color, font: FONT })] });
const cell = (text: string, o: { bold?: boolean; fill?: string; color?: string; size?: number; width?: number; center?: boolean } = {}) =>
  new TableCell({
    borders,
    width: o.width ? { size: o.width, type: WidthType.PERCENTAGE } : undefined,
    shading: o.fill ? { type: ShadingType.CLEAR, color: 'auto', fill: o.fill } : undefined,
    margins: { top: 40, bottom: 40, left: 80, right: 80 },
    children: text.split('\n').map((line) => new Paragraph({ alignment: o.center ? AlignmentType.CENTER : undefined, children: [new TextRun({ text: line, bold: o.bold, size: o.size ?? 16, color: o.color, font: FONT })] })),
  });
const table = (header: string[], rows: string[][], widths?: number[]) => new Table({
  width: { size: 100, type: WidthType.PERCENTAGE },
  rows: [
    new TableRow({ tableHeader: true, children: header.map((h, i) => cell(h, { bold: true, fill: 'EEF2F7', width: widths?.[i] })) }),
    ...rows.map((r) => new TableRow({ children: r.map((c, i) => cell(c, { width: widths?.[i] })) })),
  ],
});

export function citation(s: ResultsStudy): string {
  const authors = (s.authors ?? '').split(/;\s*/).filter(Boolean);
  const who = authors.length > 6 ? `${authors.slice(0, 6).join(', ')}, et al.` : authors.join(', ');
  return [who && `${who}.`, s.title && `${s.title.replace(/\.$/, '')}.`, s.journal && `${s.journal}.`, s.year && `${s.year}.`, s.doi && `doi:${s.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')}`]
    .filter(Boolean).join(' ');
}

function prismaText(c: PrismaCounts): string[] {
  const n = (x: number) => x.toLocaleString('en-GB');
  return [
    `Records identified: ${n(c.identified)} (${[...c.databases, ...c.otherSources].map((d) => `${d.name} ${n(d.n)}`).join('; ')}${c.registers ? `; registers ${n(c.registers)}` : ''}).`,
    `Removed before screening: ${n(c.duplicates)} duplicates${c.automation ? `, ${n(c.automation)} by automation tools` : ''}${c.otherRemoved ? `, ${n(c.otherRemoved)} for other reasons` : ''}.`,
    `Records screened: ${n(c.screened)}; excluded: ${n(c.excludedScreening)}.`,
    ...(c.stage2 ? [
      `Reports sought for retrieval: ${n(c.sought)}; not retrieved: ${n(c.notRetrieved)}.`,
      `Reports assessed for eligibility: ${n(c.assessed)}; excluded: ${n(c.excludedFullText)}${c.excludedReasons.length ? ` (${c.excludedReasons.map((r) => `${r.reason}, ${n(r.n)}`).join('; ')})` : ''}.`,
    ] : []),
    `Studies included in the review: ${n(c.included)}.`,
  ];
}

export function buildResultsDocument(i: ResultsInput): Document {
  const date = (i.date ?? new Date()).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const label = (s: ResultsStudy) => studyLabel(s.authors, s.year);
  const portrait: Paragraph[] = [];
  const landscape: (Paragraph | Table)[] = [];
  let fig = 0, tab = 0;

  portrait.push(new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: 'Results', font: FONT })] }));
  portrait.push(p(i.title, { bold: true, size: 26 }));
  portrait.push(p(`Prepared with ScreenLab on ${date}. Numbers come from the records and agreed decisions in the review; check them before submission.`, { italics: true, size: 18, color: '64748B', after: 240 }));

  portrait.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: 'Study selection', font: FONT })] }));
  if (i.prismaPng) {
    const w = 600, h = Math.round((i.prismaPng.height / i.prismaPng.width) * w);
    portrait.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ type: 'png', data: i.prismaPng.data, transformation: { width: w, height: h } })] }));
  }
  portrait.push(p(`Figure ${++fig}. PRISMA 2020 flow diagram of study selection.`, { bold: true, size: 20 }));
  for (const line of prismaText(i.counts)) portrait.push(p(line, { size: 20, after: 60 }));
  for (const w of i.counts.warnings) portrait.push(p(`Check: ${w}`, { size: 18, color: 'B45309', after: 60 }));

  // Characteristics: one row per study (landscape, as journals print it).
  if (i.extractionForm && i.extraction.length) {
    // Fields nobody filled in only make the table narrower: leave them out.
    const fields = i.extractionForm.fields.filter((f) => i.extraction.some(({ data }) => display(data[f.key]).trim()));
    landscape.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: 'Characteristics of included studies', font: FONT })] }));
    landscape.push(p(`Table ${++tab}. Characteristics of the ${i.extraction.length} included stud${i.extraction.length === 1 ? 'y' : 'ies'} (agreed extractions).`, { bold: true, size: 20 }));
    landscape.push(table(['Study', ...fields.map((f) => f.label)], i.extraction.map(({ study, data }) => [label(study), ...fields.map((f) => display(data[f.key]))])));
    landscape.push(p('', { after: 240 }));
  }

  // Risk of bias: study × item, coloured by judgement, with the summary per item.
  if (i.robForm && i.rob.length) {
    const tl = trafficLight(i.robForm, i.rob.map((r) => ({ label: label(r.study), data: r.data })));
    const cols = plotColumns(i.robForm);
    landscape.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: 'Risk of bias in included studies', font: FONT })] }));
    landscape.push(p(`Table ${++tab}. Risk of bias${i.robForm.name ? ` (${i.robForm.name})` : ''} for ${i.rob.length} stud${i.rob.length === 1 ? 'y' : 'ies'} (agreed appraisals).`, { bold: true, size: 20 }));
    landscape.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({ tableHeader: true, children: [cell('Study', { bold: true, fill: 'EEF2F7' }), ...cols.map((c) => cell(c.short, { bold: true, fill: 'EEF2F7', center: true }))] }),
        ...tl.rows.map((r) => new TableRow({
          children: [cell(r.label), ...r.cells.map((v) => {
            const tone = robTone(v);
            return cell(v || '—', { fill: tone === 'blank' ? undefined : hex(TONE_COLOR[tone]), color: tone === 'blank' ? '64748B' : 'FFFFFF', bold: true, center: true });
          })],
        })),
      ],
    }));
    landscape.push(p(cols.map((c) => `${c.short}: ${c.label}`).join('  ·  '), { size: 16, color: '475569' }));
    landscape.push(p(`Table ${++tab}. Summary of risk-of-bias judgements across studies.`, { bold: true, size: 20 }));
    landscape.push(table(['Item', 'Judgements (number of studies)'], robSummary(i.robForm, tl).map((s) => [
      `${s.column.short}${s.column.short !== s.column.label ? `: ${s.column.label}` : ''}`,
      s.parts.map((x) => `${x.answer} ${x.n} (${Math.round((x.n / s.total) * 100)}%)`).join('; '),
    ]), [45, 55]));
  }

  const refs: Paragraph[] = [
    new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: 'Studies included in the review', font: FONT })] }),
    ...(i.included.length
      ? [...i.included].sort((a, b) => label(a).localeCompare(label(b))).map((s, k) => p(`${k + 1}. ${citation(s)}`, { size: 20, after: 80 }))
      : [p('No studies have been included yet.', { italics: true })]),
  ];

  const page = (orientation: (typeof PageOrientation)[keyof typeof PageOrientation]) => ({
    page: { size: { orientation }, margin: { top: 1000, bottom: 1000, left: 1000, right: 1000 } },
  });
  return new Document({
    creator: 'ScreenLab', title: `${i.title}: results`,
    styles: { default: { document: { run: { font: FONT } } } },
    sections: [
      { properties: page(PageOrientation.PORTRAIT), children: portrait },
      ...(landscape.length ? [{ properties: page(PageOrientation.LANDSCAPE), children: landscape }] : []),
      { properties: page(PageOrientation.PORTRAIT), children: refs },
    ],
  });
}
