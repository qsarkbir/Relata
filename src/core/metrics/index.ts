// metrics の入口。指標の型と、純粋な計算関数を export する（設計書 §7.3、D-17）。
export type {
  ClosenessColumns,
  CommunityOptions,
  DegreeColumns,
  EigenvectorColumns,
  GlobalMetricId,
  GraphKind,
  MetricFailureCode,
  MetricOutcome,
  MetricsJob,
  MetricsNote,
  MetricsRequest,
  MetricsResult,
  NodeMetricId,
  NodeMetricValues,
} from './types';
export {
  COMMUNITY_RESOLUTION_MAX,
  COMMUNITY_RESOLUTION_MIN,
  DEFAULT_COMMUNITY_OPTIONS,
  GLOBAL_METRIC_IDS,
  isCommunityOptions,
  NODE_METRIC_IDS,
} from './types';
export type { CommunityResult } from './community';
// 【なぜ】`detectCommunities` は入口から export しない。graphology-communities-louvain は CommonJS で、
// 入口から辿れると画面の本体の束（index）にも入ってしまう（tree shaking が効かない）。Worker と
// テストは `./community` から直接 import する。同じ理由で、画面側（views、state、io）から値を import するときは
// この入口ではなく `./types` や `./timeSlices` を直接指す（入口を通すと `computeMetrics` と graphology-metrics まで
// 本体の束に入る）。型だけの import は束に影響しないので、入口からでよい。
export { computeMetrics } from './compute';
export type { PreparedTimeSlices, TimeSlice, TimeSlices, TimeSlicesInput } from './timeSlices';
export {
  buildTimeSlices,
  prepareTimeSlices,
  UNSTABLE_MIN_EDGES,
  UNSTABLE_MIN_NODES,
} from './timeSlices';
