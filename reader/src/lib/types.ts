// Public-side types. Mirrors packages/schema/question.ts v1.2 (content/response axes only —
// grading is never part of the public question payload).

export interface EmphasisSpan { start: number; end: number; style: 'bold' | 'underline' | 'subscript' | 'superscript' }
export interface ParagraphBlock { type: 'paragraph'; text: string; spans?: EmphasisSpan[] }
export interface ListBlock { type: 'list'; ordered: boolean; items: string[] }
export type TableCell = string | { text: string; rowspan?: number; colspan?: number } | { covered: true };
export interface TableBlock { type: 'table'; caption?: string; header?: string[]; rows: TableCell[][]; optionRows?: boolean }
export interface AnswerGridBlock { type: 'answerGrid'; digits: number; format?: string; unit?: string }
export interface FigureBlock {
  type: 'figure'; assetKey: string; linkStatus: string; caption?: string; assetFiles?: string[];
  bookletPdfPage?: number; questionPdfPage?: number;
}
export interface MathBlock { type: 'math'; latex: string; display: boolean }
export interface CodeBlock { type: 'code'; language?: string; code: string }
export interface ReferenceBlock { type: 'reference'; stimulusId: string }
export type ContentBlock = ParagraphBlock | ListBlock | TableBlock | FigureBlock | MathBlock | CodeBlock | ReferenceBlock | AnswerGridBlock;

export interface Option { label: string; blocks: ContentBlock[]; terms?: string[] }
export interface ResponseSpec {
  type: string; selectCount?: number; selectAll?: boolean; unit?: string; digits?: number; format?: string; blanks?: string[];
}
export interface SourceAnchor { sourcePdfSha256: string; sourcePdfName: string; startPage: number; endPage: number }

export interface PublicQuestion {
  schemaVersion: number; id: string; examId: string; session: number; block: string; number: number; revision: number;
  stimulusId?: string; content: ContentBlock[]; options: Option[]; response: ResponseSpec; anchor: SourceAnchor;
  publicationStatus?: string;
}
export interface Stimulus {
  id: string; layout: 'reference' | 'inline'; headQuestionId: string; blocks: ContentBlock[];
  appliesTo: string[]; panelFor: string[];
}

// grading file (fetched only when answering / after mock submission)
export interface ScoringTreatment { excludedFromScoring?: boolean; multipleAnswersAccepted?: boolean; correctOnlyScored?: boolean; note?: string }
export interface GradingSpec {
  type: string; answerLabels?: string[]; acceptedLabelSets?: string[][]; answerSequence?: string[];
  answerValue?: number; answerValuePrinted?: string; treatment?: ScoringTreatment;
}
export interface GradingEntry { grading: GradingSpec; treatment: ScoringTreatment | null }

export type LastResult = 'correct' | 'incorrect' | 'excluded' | 'all_correct';

export interface QualInfo { id: string; displayName: string; authority: string }


export interface QualificationNaming {
  sessionTemplate?: string;
  sessionUnit?: string;
  sessionGroupLabel?: string;
  bookletLabel?: string;
  blockKind?: string;
  blockLabels?: Record<string, string>;
  blockTitles?: Record<string, string>;
}
export interface QualificationPaper {
  id: string;
  label: string;
  shortLabel: string;
  order: number;
  numbering: 'restart' | 'continuous';
  aliases?: string[];
  subject?: string | null;
}
export interface QualificationSession {
  key: string;
  label: string;
  session?: number | null;
  year?: number | null;
  term?: string | null;
  status: 'published' | 'planned' | 'grading-pending' | 'non-public-cbt' | 'rights-excluded' | 'missing' | 'example';
  codeAliases?: string[];
}
export interface QualificationConfig {
  id: string;
  displayName?: string;
  authority?: string;
  shortName?: string;
  sortOrder?: number;
  category?: string;
  licenseRegistryId?: string;
  naming?: QualificationNaming;
  structure?: {
    blocks?: { id: string; label: string }[];
    curriculumKind?: string;
    curriculumLabel?: string;
  };
  papers?: QualificationPaper[];
  attribution?: {
    sourceTemplate?: string;
    questionSourceTemplate?: string;
    answerSourceLabel?: string;
    licenseNote?: string | null;
  };
  compactCode?: {
    prefix?: string;
    example?: { code: string; session: string | number; block: string; number: number };
    explainTemplate?: string;
    blockAliases?: Record<string, string>;
  };
  sessionEntries?: QualificationSession[];
}
