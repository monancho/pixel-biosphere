/** PB9 파일은 별도 규칙 표시가 없으면 기존 물리 계산을 재생한다. */
export type ObservationRule='pb9'|'floodplain-v1'
export type ObservationReader=(day:number,rule?:ObservationRule)=>void
