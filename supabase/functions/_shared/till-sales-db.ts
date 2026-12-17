/**
 * What the till-sales function asks the database: 0031's three write routes and six reads,
 * one method each.
 *
 * As ./production-db.ts: every method takes the actor FIRST and as its own argument, never
 * inside an input object. The only caller is ./till-sales.ts, which passes
 * `session.personId` there and nothing else (ADR-0025). The decision time is not a
 * parameter: the driver passes the database's now().
 *
 * EVERYTHING IS ORGANISATION-WIDE. The figures are finance's, not a branch's (ADR-0039 §6),
 * so no method takes a facility: 0031 asks every right with none.
 *
 * AN AMOUNT IS WHOLE HALALAS, a number, both ways; a QUANTITY IS DECIMAL TEXT, both ways:
 * "-1", never the number -1. A DAY is 'YYYY-MM-DD' text, never a Date: a date read as a
 * JavaScript Date is UTC midnight, a day early in Riyadh. A SEQ (int8) is decimal text.
 */

/** One branch left out of a file on purpose, by the file's own name for it (S6). */
export interface LeftOut {
  readonly label: string;
  readonly rows: number;
}

export interface ImportTillSales {
  /** The import's id, minted by the console (I-1): the retry key. */
  readonly decisionId: string;
  readonly fileName: string;
  /** S2: the VAT the file's amounts include, in basis points; 0 when they are net. */
  readonly amountsVatBp: number;
  /** The file's rows, as the console matched them to branches. What each holds is 0031's to check. */
  readonly rows: readonly Record<string, unknown>[];
  readonly leftOut: readonly LeftOut[];
  readonly note: string | null;
}

/** What erp.import_till_sales() answers. */
export interface TillSalesImportSummary {
  readonly decision_id: string;
  readonly rows: number;
  readonly lines: number;
  readonly days: number;
  readonly replaced_days: number;
  readonly new_products: number;
  readonly first_day: string;
  readonly last_day: string;
  readonly left_out_rows: number;
}

/** One line of a mapping: a pack of ours by id, and how much of it one sale uses, as decimal text. */
export interface MappingLine {
  readonly item_unit_id: string;
  readonly quantity: string;
}

export interface SetTillMapping {
  readonly decisionId: string;
  /** Named in the path, never in the body. */
  readonly tillProductId: string;
  /** The sale day it is in force from (S5). */
  readonly effectiveFrom: string;
  readonly lines: readonly MappingLine[];
  readonly reason: string;
}

export interface ClearTillMapping {
  readonly decisionId: string;
  readonly tillProductId: string;
  readonly effectiveFrom: string;
  readonly reason: string;
}

export interface ImportsQuery {
  /** One import, or null for the list. */
  readonly decisionId: string | null;
  /** A page ends before this seq, or null for the newest. */
  readonly beforeSeq: string | null;
  readonly limit: number;
}

export interface ProductsQuery {
  /** The day whose mapping is shown, or null for today in Riyadh. */
  readonly on: string | null;
  readonly unmappedOnly: boolean;
  /** A page starts after this code and id, both or neither. */
  readonly afterCode: string | null;
  readonly afterId: string | null;
  readonly limit: number;
}

export interface Period {
  /** The first day, and the day after the last. */
  readonly from: string;
  readonly to: string;
}

export interface BranchPeriod extends Period {
  readonly branchId: string;
}

/** One import, as erp.till_sales_imports() lists it, newest first. */
export interface TillSalesImportRow {
  readonly decision_id: string;
  readonly seq: string;
  readonly brand_id: string;
  readonly file_name: string;
  readonly amounts_vat_bp: number;
  readonly first_day: string;
  readonly last_day: string;
  readonly row_count: number;
  readonly line_count: number;
  readonly day_count: number;
  /** How many of its days it still stands for: the rest were imported again since (S3). */
  readonly standing_day_count: number;
  /** Without VAT, whole halalas. */
  readonly amount_minor: number;
  readonly left_out: readonly LeftOut[];
  readonly left_out_row_count: number;
  readonly note: string | null;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly currency: string;
}

/** One till product, as erp.till_products() lists it, with the mapping in force on the day asked. */
export interface TillProductRow {
  readonly till_product_id: string;
  readonly brand_id: string;
  readonly code: string;
  readonly name: string;
  /** The import that first named it, or null where Lazywait's menu did (ADR-0146). */
  readonly first_decision_id: string | null;
  readonly first_seen_at: string;
  readonly mapping_decision_id: string | null;
  readonly mapping_effective_from: string | null;
  readonly mapping_line_count: number | null;
  /** The menu sync that first listed it, or null where an import named it first. */
  readonly first_menu_sync_id: string | null;
  /** Its Lazywait menu price, VAT included, in whole halalas, or null where the menu states none. */
  readonly menu_price_minor: number | null;
  readonly menu_category_name: string | null;
}

/** One mapping decision about a product, newest day first. */
export interface TillMappingRow {
  readonly decision_id: string;
  readonly seq: string;
  readonly kind: 'mapping_set' | 'mapping_cleared';
  readonly effective_from: string;
  readonly in_force_today: boolean;
  readonly reason: string;
  readonly actor_id: string;
  readonly decided_at: string;
  /** 0031's jsonb: each line's pack, item and quantities as text. */
  readonly lines: unknown;
}

/** One branch's sales over a period, without VAT. */
export interface TillBranchRow {
  readonly branch_id: string;
  readonly branch_code: string;
  readonly branch_name_en: string;
  readonly branch_name_ar: string;
  readonly day_count: number;
  readonly amount_minor: number;
  /** What sold with no mapping on its day: "should have used" says less than it seems while this is not 0. */
  readonly unmapped_amount_minor: number;
  readonly unmapped_line_count: number;
  readonly currency: string;
}

/** One product's sales at a branch over a period. */
export interface TillProductSalesRow {
  readonly till_product_id: string;
  readonly code: string;
  readonly name: string;
  readonly quantity: string;
  readonly amount_minor: number;
  readonly unmapped_quantity: string;
  readonly currency: string;
}

/** One item: what a branch's sales should have used beside what arrived, in its base unit (S7). */
export interface TillUsageRow {
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly expected_base_quantity: string;
  readonly received_base_quantity: string;
  readonly difference_base_quantity: string;
}

export interface TillSalesDb {
  importTillSales(actor: string, input: ImportTillSales): Promise<TillSalesImportSummary>;
  setTillProductMapping(actor: string, input: SetTillMapping): Promise<void>;
  clearTillProductMapping(actor: string, input: ClearTillMapping): Promise<void>;
  tillSalesImports(actor: string, query: ImportsQuery): Promise<readonly TillSalesImportRow[]>;
  tillProducts(actor: string, query: ProductsQuery): Promise<readonly TillProductRow[]>;
  tillProductMappings(actor: string, tillProductId: string): Promise<readonly TillMappingRow[]>;
  tillSalesByBranch(actor: string, query: Period): Promise<readonly TillBranchRow[]>;
  tillSalesByProduct(actor: string, query: BranchPeriod): Promise<readonly TillProductSalesRow[]>;
  tillSalesUsage(actor: string, query: BranchPeriod): Promise<readonly TillUsageRow[]>;
}
