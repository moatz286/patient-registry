import { IsIn } from 'class-validator';

// The subset of HomeVisitStatus a technician can move a visit through
// themselves once matched — REQUESTED/MATCHED/CANCELLED/UNMATCHED are all
// set by the dispatch service or a cancel action, never this endpoint.
export const TECHNICIAN_DRIVABLE_STATUSES = [
  'EN_ROUTE',
  'IN_PROGRESS',
  'COMPLETED',
] as const;
export type TechnicianDrivableStatus =
  (typeof TECHNICIAN_DRIVABLE_STATUSES)[number];

export class UpdateVisitProgressDto {
  @IsIn(TECHNICIAN_DRIVABLE_STATUSES)
  status!: TechnicianDrivableStatus;
}
