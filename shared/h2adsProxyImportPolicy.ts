export const H2ADS_PROXY_IMPORT_BATCH_SIZE = 4;
export const H2ADS_PROXY_IMPORT_MAX_LINES = 1000;
export type H2AdsImportHealthCounts = {
  added:number; duplicates:number; invalid:number; failed:number; inconclusive:number;
};
