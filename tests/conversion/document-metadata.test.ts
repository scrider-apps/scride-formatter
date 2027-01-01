import { describe, it, expect } from 'vitest';

import { Delta } from '@scrider/delta';

import { deltaToHtml } from '../../src/conversion/html/delta-to-html';
import { documentMetadataToPresentation } from '../../src/conversion/html/document-presentation';
import {
  DOCUMENT_STYLE_FIELDS,
  documentStyle,
  normalizeHeadingSizes,
  resolveFormulaSize,
  resolveFormulaSpacing,
  resolveFormulaTagIndent,
  resolveTableSpacing,
  sameDocumentStyle,
  withDocumentStyle,
} from '../../src';
import type { ScriderDocumentMetadata } from '../../src/schema/document-metadata';

const paragraphs = (): Delta =>
  new Delta().insert('Line one').insert('\n').insert('Line two').insert('\n');

const listDelta = (): Delta => new Delta().insert('Item').insert('\n', { list: 'bullet' });

describe('documentMetadataToPresentation', () => {
  it('maps presentation-relevant fields', () => {
    const metadata: ScriderDocumentMetadata = {
      lineSpacing: 1.5,
      paragraphSpacingBeforeEm: 0.25,
      paragraphSpacingAfterEm: 0.5,
      textIndentCm: 1.25,
      listBlockIndentCm: 0.75,
    };

    expect(documentMetadataToPresentation(metadata)).toEqual({
      lineSpacing: 1.5,
      paragraphSpacingBeforeEm: 0.25,
      paragraphSpacingAfterEm: 0.5,
      textIndentCm: 1.25,
      listBlockIndentCm: 0.75,
    });
  });

  it('ignores heading/table fields (projected on other paths)', () => {
    const metadata: ScriderDocumentMetadata = {
      lineSpacing: 2,
      headingAlign: 'center',
      headingBold: true,
      headingSizeGridPreset: 'scrider',
      headingAuto: true,
      tablePresentation: { grid: true },
    };

    expect(documentMetadataToPresentation(metadata)).toEqual({ lineSpacing: 2 });
  });

  it('maps document font; size only in pt', () => {
    expect(
      documentMetadataToPresentation({ defaultFont: 'Georgia', defaultFontSize: '14pt' }),
    ).toEqual({ fontFamily: 'Georgia', fontSize: '14pt' });
    expect(documentMetadataToPresentation({ defaultFontSize: '16px' })).toBeUndefined();
    expect(documentMetadataToPresentation({ defaultFont: ' inherit ' })).toBeUndefined();
  });

  it('returns undefined for undefined input', () => {
    expect(documentMetadataToPresentation(undefined)).toBeUndefined();
  });

  it('returns undefined when no presentation fields are present', () => {
    expect(documentMetadataToPresentation({ headingAlign: 'left' })).toBeUndefined();
    expect(documentMetadataToPresentation({ pageColumns: { count: 2 } })).toBeUndefined();
    expect(
      documentMetadataToPresentation({ pageColumns: { count: 2, weights: [3333, 6667] } }),
    ).toBeUndefined();
    expect(documentMetadataToPresentation({})).toBeUndefined();
  });
});

describe('resolveFormulaSize', () => {
  it('is the surrounding text size by default', () => {
    expect(resolveFormulaSize(undefined)).toEqual({ scale: 1 });
    expect(resolveFormulaSize({})).toEqual({ scale: 1 });
    expect(resolveFormulaSize({ formulaScale: 0, formulaSizePt: -2 })).toEqual({ scale: 1 });
  });

  it('reads the scale or pt; the scale wins when both are set', () => {
    expect(resolveFormulaSize({ formulaScale: 1.1 })).toEqual({ scale: 1.1 });
    expect(resolveFormulaSize({ formulaSizePt: 14 })).toEqual({ pt: 14 });
    expect(resolveFormulaSize({ formulaScale: 0.9, formulaSizePt: 14 })).toEqual({ scale: 0.9 });
  });

  it('does not touch the HTML of a document', () => {
    const delta = new Delta().insert({ formula: 'x' }).insert('\n');
    expect(deltaToHtml(delta, { documentMetadata: { formulaSizePt: 20 } })).toBe(
      deltaToHtml(delta),
    );
  });
});

describe('resolveFormulaSpacing', () => {
  it('is 1.1em before and after by default', () => {
    expect(resolveFormulaSpacing(undefined)).toEqual({
      before: { em: 1.1 },
      after: { em: 1.1 },
    });
    expect(resolveFormulaSpacing({})).toEqual({ before: { em: 1.1 }, after: { em: 1.1 } });
    expect(
      resolveFormulaSpacing({ formulaSpacingBeforeEm: -1, formulaSpacingAfterPt: -2 }),
    ).toEqual({
      before: { em: 1.1 },
      after: { em: 1.1 },
    });
  });

  it('reads the em pair or the pt pair; em wins when both are set', () => {
    expect(
      resolveFormulaSpacing({ formulaSpacingBeforeEm: 0.5, formulaSpacingAfterEm: 0 }),
    ).toEqual({
      before: { em: 0.5 },
      after: { em: 0 },
    });
    expect(resolveFormulaSpacing({ formulaSpacingBeforePt: 8, formulaSpacingAfterPt: 12 })).toEqual(
      {
        before: { pt: 8 },
        after: { pt: 12 },
      },
    );
    expect(
      resolveFormulaSpacing({
        formulaSpacingBeforeEm: 0.4,
        formulaSpacingBeforePt: 8,
        formulaSpacingAfterPt: 12,
      }),
    ).toEqual({ before: { em: 0.4 }, after: { em: 1.1 } });
  });

  it('does not touch the HTML of a document', () => {
    const delta = new Delta().insert({ formula: 'x' }).insert('\n');
    expect(
      deltaToHtml(delta, {
        documentMetadata: { formulaSpacingBeforePt: 8, formulaSpacingAfterPt: 8 },
      }),
    ).toBe(deltaToHtml(delta));
  });
});

describe('resolveFormulaTagIndent', () => {
  it('is 1em by default', () => {
    expect(resolveFormulaTagIndent(undefined)).toEqual({ em: 1 });
    expect(resolveFormulaTagIndent({})).toEqual({ em: 1 });
    expect(resolveFormulaTagIndent({ formulaTagIndentEm: -1, formulaTagIndentPt: -2 })).toEqual({
      em: 1,
    });
  });

  it('reads em or pt; em wins when both are set; 0 is the right edge', () => {
    expect(resolveFormulaTagIndent({ formulaTagIndentEm: 0.5 })).toEqual({ em: 0.5 });
    expect(resolveFormulaTagIndent({ formulaTagIndentPt: 0 })).toEqual({ pt: 0 });
    expect(resolveFormulaTagIndent({ formulaTagIndentEm: 0, formulaTagIndentPt: 6 })).toEqual({
      em: 0,
    });
  });

  it('does not touch the HTML of a document', () => {
    const delta = new Delta().insert({ formula: 'x' }).insert('\n');
    expect(deltaToHtml(delta, { documentMetadata: { formulaTagIndentPt: 0 } })).toBe(
      deltaToHtml(delta),
    );
  });
});

describe('resolveTableSpacing', () => {
  it('reads a full valid value only; 0 is a value', () => {
    const tableSpacing = { unit: 'pt' as const, before: 0, after: 6 };
    expect(resolveTableSpacing({ tableSpacing })).toEqual(tableSpacing);
    expect(resolveTableSpacing({})).toBeNull();
    expect(resolveTableSpacing(null)).toBeNull();
    for (const broken of [
      { ...tableSpacing, before: -1 },
      { ...tableSpacing, unit: 'px' },
      { unit: 'em', before: 1 },
    ]) {
      expect(resolveTableSpacing({ tableSpacing: broken as never })).toBeNull();
    }
  });

  it('is a part of the document style', () => {
    expect(DOCUMENT_STYLE_FIELDS).toContain('tableSpacing');
  });
});

describe('document style', () => {
  const file: ScriderDocumentMetadata = {
    defaultFont: 'Times New Roman',
    defaultFontSize: '14pt',
    headingSizes: ['14pt', '14pt', '14pt', '14pt', '14pt', '14pt'],
    tableFormat: { align: 'center' },
    listFirstLine: true,
    formulaScale: 1,
    formulaSpacingBeforeEm: 0.5,
    formulaSpacingAfterEm: 0.5,
    formulaTagIndentEm: 0,
    pageLayout: 'normal',
    pageOrientation: 'landscape',
    pageColumns: { count: 2, minWidthPx: 240, maxWidthPx: 760, weights: [3333, 6667] },
    academicView: true,
  };

  it('takes only the style fields that are set', () => {
    expect(documentStyle(file)).toEqual({
      defaultFont: 'Times New Roman',
      defaultFontSize: '14pt',
      headingSizes: ['14pt', '14pt', '14pt', '14pt', '14pt', '14pt'],
      tableFormat: { align: 'center' },
      listFirstLine: true,
      formulaScale: 1,
      formulaSpacingBeforeEm: 0.5,
      formulaSpacingAfterEm: 0.5,
      formulaTagIndentEm: 0,
    });
    expect(documentStyle(undefined)).toEqual({});
  });

  it('returns to a style: drops style fields it lacks, keeps the rest', () => {
    const changed: ScriderDocumentMetadata = {
      ...withDocumentStyle(file, { ...documentStyle(file), headingSizes: [] }),
      headingSizeGridPreset: 'word',
      lineSpacing: 2,
      formulaSpacingBeforeEm: 1.1,
      listFirstLine: false,
      pageLayout: 'wide',
      origin: { name: 'thesis.docx', style: documentStyle(file) },
    };
    const back = withDocumentStyle(changed, changed.origin!.style);
    expect(back).toEqual({ ...file, pageLayout: 'wide', origin: changed.origin });
    expect(sameDocumentStyle(back, file)).toBe(true);
  });

  it('compares by value, not by reference', () => {
    expect(sameDocumentStyle(file, structuredClone(file))).toBe(true);
    expect(sameDocumentStyle(file, { ...file, pageLayout: 'wide' })).toBe(true);
    expect(sameDocumentStyle(file, { ...file, pageColumns: { count: 1, maxWidthPx: 640 } })).toBe(
      true,
    );
    expect(sameDocumentStyle(file, { ...file, headingSizes: ['16pt'] })).toBe(false);
    expect(sameDocumentStyle(file, { ...file, lineSpacing: 1.5 })).toBe(false);
    expect(sameDocumentStyle(file, { ...file, formulaSpacingBeforeEm: 1.1 })).toBe(false);
    expect(sameDocumentStyle(file, { ...file, listFirstLine: false })).toBe(false);
    expect(sameDocumentStyle({}, null)).toBe(true);
  });

  it('style fields are metadata fields, without layout and page numbers', () => {
    expect(DOCUMENT_STYLE_FIELDS).toContain('listFirstLine');
    expect(DOCUMENT_STYLE_FIELDS).toContain('listLeftIndent');
    expect(DOCUMENT_STYLE_FIELDS).toContain('listIntervalIndent');
    expect(DOCUMENT_STYLE_FIELDS).toContain('listTopPadding');
    expect(DOCUMENT_STYLE_FIELDS).toContain('formulaScale');
    expect(DOCUMENT_STYLE_FIELDS).toContain('formulaSizePt');
    expect(DOCUMENT_STYLE_FIELDS).toContain('formulaSpacingBeforeEm');
    expect(DOCUMENT_STYLE_FIELDS).toContain('formulaTagIndentEm');
    expect(DOCUMENT_STYLE_FIELDS).not.toContain('pageLayout');
    expect(DOCUMENT_STYLE_FIELDS).not.toContain('pageOrientation');
    expect(DOCUMENT_STYLE_FIELDS).not.toContain('pageColumns');
    expect(DOCUMENT_STYLE_FIELDS).not.toContain('pageNumbers');
    expect(DOCUMENT_STYLE_FIELDS).not.toContain('numberedHeaders');
    expect(DOCUMENT_STYLE_FIELDS).not.toContain('academicView');
    expect(DOCUMENT_STYLE_FIELDS).not.toContain('repeatTableHeader');
    expect(DOCUMENT_STYLE_FIELDS).not.toContain('origin');
  });
});

describe('deltaToHtml documentMetadata', () => {
  it('projects lineSpacing onto paragraphs, matching documentPresentation', () => {
    const metadata: ScriderDocumentMetadata = { lineSpacing: 1.5 };

    const viaMetadata = deltaToHtml(paragraphs(), { documentMetadata: metadata });
    const viaPresentation = deltaToHtml(paragraphs(), {
      documentPresentation: { lineSpacing: 1.5 },
    });

    expect(viaMetadata).toMatch(/<p[^>]*line-height:1\.5/);
    expect(viaMetadata).toMatch(/mso-line-height-alt:150%/);
    expect(viaMetadata).toBe(viaPresentation);
  });

  it('projects paragraph spacing and first-line indent', () => {
    const metadata: ScriderDocumentMetadata = {
      paragraphSpacingAfterEm: 0.5,
      textIndentCm: 1.25,
    };

    const html = deltaToHtml(paragraphs(), { documentMetadata: metadata });

    expect(html).toMatch(/margin-bottom:0\.5em/);
    expect(html).toMatch(/text-indent:1\.25cm/);
  });

  it('maps paragraph spacing in pt and projects it as pt', () => {
    const metadata: ScriderDocumentMetadata = {
      paragraphSpacingBeforePt: 0,
      paragraphSpacingAfterPt: 8,
    };

    expect(documentMetadataToPresentation(metadata)).toEqual({
      paragraphSpacingBeforePt: 0,
      paragraphSpacingAfterPt: 8,
    });

    const html = deltaToHtml(paragraphs(), { documentMetadata: metadata });
    expect(html).toMatch(/margin-top:0pt/);
    expect(html).toMatch(/margin-bottom:8pt/);
  });

  it('keeps em when pt is stored beside it', () => {
    const metadata: ScriderDocumentMetadata = {
      paragraphSpacingBeforeEm: 0.25,
      paragraphSpacingAfterPt: 8,
    };

    expect(documentMetadataToPresentation(metadata)).toEqual({
      paragraphSpacingBeforeEm: 0.25,
      paragraphSpacingAfterPt: 8,
    });

    const html = deltaToHtml(paragraphs(), { documentMetadata: metadata });
    expect(html).toMatch(/margin-top:0\.25em/);
    expect(html).not.toMatch(/8pt/);
    expect(html).not.toMatch(/margin-bottom:/);
  });

  it('projects document font onto text blocks; headings get the family only', () => {
    const metadata: ScriderDocumentMetadata = {
      defaultFont: 'Times New Roman',
      defaultFontSize: '14pt',
    };
    const delta = new Delta()
      .insert('Title')
      .insert('\n', { header: 1 })
      .insert('Body')
      .insert('\n')
      .insert('Item')
      .insert('\n', { list: 'bullet' })
      .insert('code')
      .insert('\n', { 'code-block': 'plain' });

    const html = deltaToHtml(delta, { documentMetadata: metadata });

    expect(html).toMatch(/<h1[^>]*font-family:'Times New Roman'/);
    expect(html).not.toMatch(/<h1[^>]*font-size:14pt/);
    expect(html).toMatch(/<p[^>]*font-family:'Times New Roman'; font-size:14pt[^>]*>Body/);
    expect(html).toMatch(/<li[^>]*font-family:'Times New Roman'; font-size:14pt/);
    expect(html).not.toMatch(/<pre[^>]*font-family/);
  });

  it('keeps inline font spans over the document font', () => {
    const delta = new Delta().insert('Mono', { font: 'Courier New' }).insert('\n');
    const html = deltaToHtml(delta, { documentMetadata: { defaultFont: 'Georgia' } });

    expect(html).toMatch(/<p[^>]*font-family:Georgia/);
    expect(html).toMatch(/<span[^>]*font-family: ?Courier New[^>]*>Mono/);
  });

  it('projects document font onto simple table cells', () => {
    const delta = new Delta()
      .insert('A')
      .insert('\n', { 'table-row': 1, 'table-col': 1 })
      .insert('B')
      .insert('\n', { 'table-row': 2, 'table-col': 1 });
    const html = deltaToHtml(delta, {
      documentMetadata: { defaultFont: 'Georgia', defaultFontSize: '14pt' },
    });

    expect(html).toMatch(/<td[^>]*font-family:Georgia; font-size:14pt[^>]*>/);
  });

  it('projects listBlockIndentCm onto top-level lists', () => {
    const metadata: ScriderDocumentMetadata = { listBlockIndentCm: 0.75 };

    const viaMetadata = deltaToHtml(listDelta(), { documentMetadata: metadata });
    const viaPresentation = deltaToHtml(listDelta(), {
      documentPresentation: { listBlockIndentCm: 0.75 },
    });

    expect(viaMetadata).toMatch(/margin-left:0\.75cm/);
    expect(viaMetadata).toBe(viaPresentation);
  });

  it('projects list left indent and interval onto top-level lists', () => {
    const metadata: ScriderDocumentMetadata = {
      listLeftIndent: 'marker',
      listIntervalIndent: '1.5em',
    };

    const html = deltaToHtml(listDelta(), { documentMetadata: metadata });

    expect(html).toMatch(/margin-left:2em/);
    expect(html).toMatch(/margin-top:1\.5em/);
    expect(html).toMatch(/margin-bottom:1\.5em/);
    expect(html).not.toMatch(/padding-left/);
  });

  it('stacks list left indent on list block cm', () => {
    const html = deltaToHtml(listDelta(), {
      documentMetadata: { listBlockIndentCm: 0.75, listLeftIndent: 'text' },
    });

    expect(html).toMatch(/margin-left:calc\(0\.75cm \+ 0\.5em\)/);
    expect(html).toMatch(/padding-left:1\.25em/);
  });

  it('gives explicit documentPresentation precedence over documentMetadata', () => {
    const html = deltaToHtml(paragraphs(), {
      documentPresentation: { lineSpacing: 2 },
      documentMetadata: { lineSpacing: 1.5 },
    });

    expect(html).toMatch(/line-height:2/);
    expect(html).not.toMatch(/line-height:1\.5/);
  });

  it('is a no-op on paragraphs when metadata has only heading fields', () => {
    const withMeta = deltaToHtml(paragraphs(), {
      documentMetadata: { headingAlign: 'center' },
    });
    const plain = deltaToHtml(paragraphs());

    expect(withMeta).toBe(plain);
  });

  it('does not apply line-height to headings', () => {
    const delta = new Delta()
      .insert('Title')
      .insert('\n', { header: 2 })
      .insert('Body')
      .insert('\n');

    const html = deltaToHtml(delta, { documentMetadata: { lineSpacing: 1.5 } });

    expect(html).toMatch(/<h2[^>]*>/);
    expect(html).not.toMatch(/<h2[^>]*line-height/);
  });

  it('projects headingAlign / headingBold / size-grid onto h1–h6', () => {
    const delta = new Delta().insert('Title').insert('\n', { header: 1 });

    const html = deltaToHtml(delta, {
      documentMetadata: {
        headingAlign: 'center',
        headingBold: true,
        headingSizeGridPreset: 'scrider',
      },
    });

    expect(html).toMatch(/<h1[^>]*text-align: center/);
    expect(html).toMatch(/<h1[^>]*font-weight: bold/);
    expect(html).toMatch(/<h1[^>]*font-size: 32pt/);
  });

  it('baked align on heading wins over metadata headingAlign', () => {
    const delta = new Delta().insert('Title').insert('\n', { header: 2, align: 'right' });

    const html = deltaToHtml(delta, {
      documentMetadata: { headingAlign: 'center' },
    });

    expect(html).toMatch(/text-align: right/);
    expect(html).not.toMatch(/text-align: center/);
  });

  it('headingSizes win over the size grid; a wrong value is ignored', () => {
    const delta = new Delta()
      .insert('Title')
      .insert('\n', { header: 1 })
      .insert('Sub')
      .insert('\n', { header: 3 });
    const sizes = ['14pt', '14pt', '13.5pt', '12pt', '12pt', '12pt'];

    const html = deltaToHtml(delta, {
      documentMetadata: { headingSizeGridPreset: 'scrider', headingSizes: sizes },
    });
    expect(html).toMatch(/<h1[^>]*font-size: 14pt/);
    expect(html).toMatch(/<h3[^>]*font-size: 13\.5pt/);

    const auto = deltaToHtml(delta, {
      documentMetadata: { headingAuto: true, headingSizes: sizes },
    });
    expect(auto).not.toMatch(/font-size:/);

    const wrong = deltaToHtml(delta, {
      documentMetadata: { headingSizeGridPreset: 'scrider', headingSizes: ['14pt'] },
    });
    expect(wrong).toMatch(/<h1[^>]*font-size: 32pt/);
    expect(normalizeHeadingSizes(['14px', '1', '2', '3', '4', '5'])).toBeUndefined();
  });

  it('headingAuto skips size-grid font-size', () => {
    const delta = new Delta().insert('Title').insert('\n', { header: 1 });

    const html = deltaToHtml(delta, {
      documentMetadata: {
        headingAuto: true,
        headingSizeGridPreset: 'scrider',
        headingBold: true,
      },
    });

    expect(html).toMatch(/font-weight: bold/);
    expect(html).not.toMatch(/font-size:/);
  });

  it('does not indent headings from textIndentCm alone', () => {
    const delta = new Delta()
      .insert('Title')
      .insert('\n', { header: 2 })
      .insert('Body')
      .insert('\n');

    const html = deltaToHtml(delta, { documentMetadata: { textIndentCm: 1.25 } });

    expect(html).toMatch(/<p[^>]*text-indent:1\.25cm/);
    expect(html).not.toMatch(/<h2[^>]*text-indent/);
  });

  it('aligns paragraphs and list items by textAlign; a block align wins, left too', () => {
    const delta = new Delta()
      .insert('Title')
      .insert('\n', { header: 2 })
      .insert('Body')
      .insert('\n')
      .insert('Item')
      .insert('\n', { list: 'bullet' })
      .insert('Left')
      .insert('\n', { align: 'left' })
      .insert('Center')
      .insert('\n', { align: 'center' });

    const html = deltaToHtml(delta, { documentMetadata: { textAlign: 'justify' } });

    expect(html).not.toMatch(/<h2[^>]*text-align/);
    expect(html).toMatch(/<p[^>]*text-align: justify[^>]*>Body/);
    expect(html).toMatch(/<li[^>]*text-align: justify[^>]*>Item/);
    expect(html).toMatch(/<p[^>]*text-align: left[^>]*>Left/);
    expect(html).toMatch(/<p[^>]*text-align: center[^>]*>Center/);

    const plain = deltaToHtml(new Delta().insert('Body').insert('\n'));
    expect(plain).not.toContain('text-align');
  });

  it('indents headings when headingTextIndent is on', () => {
    const delta = new Delta()
      .insert('Title')
      .insert('\n', { header: 2 })
      .insert('Body')
      .insert('\n');

    const html = deltaToHtml(delta, {
      documentMetadata: { textIndentCm: 1.25, headingTextIndent: true },
    });

    expect(html).toMatch(/<h2[^>]*text-indent:1\.25cm/);
    expect(html).toMatch(/<p[^>]*text-indent:1\.25cm/);
  });

  it('headingTextIndent is a no-op without textIndentCm', () => {
    const delta = new Delta().insert('Title').insert('\n', { header: 1 });

    const withFlag = deltaToHtml(delta, { documentMetadata: { headingTextIndent: true } });

    expect(withFlag).toBe(deltaToHtml(delta));
  });

  it('skips heading indent on center / right aligned headings', () => {
    const delta = new Delta()
      .insert('Centered')
      .insert('\n', { header: 1 })
      .insert('Right')
      .insert('\n', { header: 2, align: 'right' });

    const html = deltaToHtml(delta, {
      documentMetadata: { textIndentCm: 1.25, headingTextIndent: true, headingAlign: 'center' },
    });

    expect(html).not.toMatch(/<h1[^>]*text-indent/);
    expect(html).not.toMatch(/<h2[^>]*text-indent/);
  });

  it('baked left align keeps heading indent under a centered policy', () => {
    const delta = new Delta().insert('Title').insert('\n', { header: 3, align: 'left' });

    const html = deltaToHtml(delta, {
      documentMetadata: { textIndentCm: 1, headingTextIndent: true, headingAlign: 'center' },
    });

    expect(html).toMatch(/<h3[^>]*text-indent:1cm/);
  });

  it('per-line scrider-text-indent on a heading wins over heading policy', () => {
    const delta = new Delta()
      .insert('Title')
      .insert('\n', { header: 2, 'scrider-text-indent': '2cm' });

    const html = deltaToHtml(delta, {
      documentMetadata: { textIndentCm: 1.25, headingTextIndent: true },
    });

    expect(html).toMatch(/<h2[^>]*text-indent:2cm/);
    expect(html).not.toMatch(/text-indent:1\.25cm/);
  });

  it('per-line scrider-text-indent on a heading applies without heading policy', () => {
    const delta = new Delta()
      .insert('Title')
      .insert('\n', { header: 2, 'scrider-text-indent': '1.25cm' });

    expect(deltaToHtml(delta)).toMatch(/<h2[^>]*text-indent:1\.25cm/);
  });

  it('uses metadata.tablePresentation when tablePresentation option is omitted', () => {
    const delta = new Delta()
      .insert('A')
      .insert('\n', { 'table-row': 0, 'table-col': 0, 'table-header': true })
      .insert('B')
      .insert('\n', { 'table-row': 1, 'table-col': 0 });

    const html = deltaToHtml(delta, {
      documentMetadata: { tablePresentation: { grid: true, borderColor: '#abc123' } },
    });

    expect(html).toMatch(/border[^"]*#abc123|#abc123/);
  });
});
