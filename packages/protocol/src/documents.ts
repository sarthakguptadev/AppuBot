/**
 * Documents and data a bot makes (`create_document`, `query_data`, `show_dashboard`): the shapes the bridge sends.
 * A chart is the same everywhere (inside a document, a slide or a dashboard tile): categories along one axis and one
 * or more series of numbers.
 */
import { z } from 'zod';

export const DOCUMENT_FORMATS = ['pdf', 'docx', 'xlsx', 'pptx'] as const;
export const DocumentFormat = z.enum(DOCUMENT_FORMATS);
export type DocumentFormat = z.infer<typeof DocumentFormat>;

export const CHART_TYPES = ['bar', 'line', 'area', 'pie', 'donut', 'scatter'] as const;
export const ChartType = z.enum(CHART_TYPES);
export type ChartType = z.infer<typeof ChartType>;

/** how numbers read: plain (1,234.5), `percent` (0.12 is 12%), or a currency code (USD, EUR, INR…) */
export const ValueFormat = z.string().regex(/^(number|percent|[A-Za-z]{3})$/);

export const ChartSpecSchema = z.object({
  type: ChartType,
  title: z.string().max(200).optional(),
  /** the categories (x axis); a scatter's x values */
  labels: z.array(z.union([z.string().max(200), z.number()])).max(5000),
  series: z.array(z.object({ name: z.string().max(120), values: z.array(z.number().nullable()).max(5000) })).min(1).max(12),
  stacked: z.boolean().optional(),
  horizontal: z.boolean().optional(),
  format: ValueFormat.optional(),
});
export type ChartSpec = z.infer<typeof ChartSpecSchema>;

/** A table name a query uses for a file: letters, digits and _, starting with a letter or _. */
export const DataTableName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,62}$/);
/** Files to query, by the table name the SQL uses for each: CSV, TSV, Excel (.xlsx), Parquet or JSON. */
export const DataSourcesSchema = z.record(DataTableName, z.string().min(1).max(4096));
export type DataSources = z.infer<typeof DataSourcesSchema>;

export const SheetCell = z.union([z.string().max(32_000), z.number(), z.boolean(), z.null()]);
export const SheetSpecSchema = z.object({
  name: z.string().min(1).max(31),
  columns: z.array(z.string().max(200)).max(500).optional(),
  rows: z.array(z.array(SheetCell).max(500)).max(200_000).optional(),
  /** the sheet as a query's result over `data` (instead of columns and rows) */
  sql: z.string().min(1).max(20_000).optional(),
});
export type SheetSpec = z.infer<typeof SheetSpecSchema>;

export const SlideSpecSchema = z.object({
  title: z.string().max(300).optional(),
  content: z.string().max(40_000).optional(),
  notes: z.string().max(20_000).optional(),
});
export type SlideSpec = z.infer<typeof SlideSpecSchema>;

export const DocumentParamsSchema = z.object({
  format: DocumentFormat,
  title: z.string().min(1).max(200),
  /** the file's name without its extension (else made from the title) */
  name: z.string().max(120).optional(),
  /** PDF and Word: the whole document as Markdown */
  content: z.string().max(1_000_000).optional(),
  slides: z.array(SlideSpecSchema).max(200).optional(),
  sheets: z.array(SheetSpecSchema).max(30).optional(),
  data: DataSourcesSchema.optional(),
  landscape: z.boolean().optional(),
});
export type DocumentParams = z.infer<typeof DocumentParamsSchema>;

export const TILE_KINDS = ['number', 'table', ...CHART_TYPES] as const;
export const DashboardTileSchema = z.object({
  title: z.string().min(1).max(120),
  sql: z.string().min(1).max(20_000),
  show: z.enum(TILE_KINDS),
  stacked: z.boolean().optional(),
  horizontal: z.boolean().optional(),
  format: ValueFormat.optional(),
  width: z.enum(['full', 'half', 'third']).optional(),
});
export type DashboardTile = z.infer<typeof DashboardTileSchema>;

export const DashboardParamsSchema = z.object({
  title: z.string().min(1).max(120),
  data: DataSourcesSchema,
  tiles: z.array(DashboardTileSchema).min(1).max(24),
});
export type DashboardParams = z.infer<typeof DashboardParamsSchema>;

export const DataQueryParamsSchema = z.object({
  data: DataSourcesSchema,
  /** leave out to see each table's columns, types, row count and first rows */
  sql: z.string().min(1).max(20_000).optional(),
  limit: z.number().int().min(1).max(1000).default(100),
});
export type DataQueryParams = z.infer<typeof DataQueryParamsSchema>;
