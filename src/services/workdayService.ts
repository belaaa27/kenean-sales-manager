import { apiRequest } from "../lib/api";

export interface DailyWorkday {
  id: number;
  work_date: string;
  status: "OPEN" | "CLOSED";
  opened_at: string;
  closed_at: string | null;
  closing_notes: string | null;
  created_at: string;
  updated_at: string;
}

interface OpenWorkdayResponse {
  workday: DailyWorkday | null;
}

interface WorkdaysListResponse {
  workdays: DailyWorkday[];
}

interface WorkdaySingleResponse {
  workday: DailyWorkday;
}

const WORKDAYS_BASE_PATH = "/api/v1/workdays";

export async function getOpenWorkday(): Promise<DailyWorkday | null> {
  const response = await apiRequest<OpenWorkdayResponse>(
    `${WORKDAYS_BASE_PATH}/open`,
    {
      method: "GET",
    },
  );
  return response.workday ?? null;
}

export async function getWorkdays(limit = 30): Promise<DailyWorkday[]> {
  const safeLimit =
    typeof limit === "number" &&
    Number.isInteger(limit) &&
    limit >= 1 &&
    limit <= 200
      ? limit
      : 30;

  const response = await apiRequest<WorkdaysListResponse>(
    `${WORKDAYS_BASE_PATH}?limit=${safeLimit}`,
    {
      method: "GET",
    },
  );
  return Array.isArray(response.workdays) ? response.workdays : [];
}

export async function openWorkday(workDate?: string): Promise<DailyWorkday> {
  const body =
    typeof workDate === "string" && workDate.trim() !== ""
      ? { work_date: workDate.trim() }
      : undefined;

  const response = await apiRequest<WorkdaySingleResponse>(
    `${WORKDAYS_BASE_PATH}/open`,
    {
      method: "POST",
      body,
    },
  );
  return response.workday;
}

export async function closeWorkday(
  id: number,
  closingNotes?: string | null,
): Promise<DailyWorkday> {
  const trimmedNotes =
    typeof closingNotes === "string" ? closingNotes.trim() : "";
  const normalizedNotes = trimmedNotes.length > 0 ? trimmedNotes : null;

  const response = await apiRequest<WorkdaySingleResponse>(
    `${WORKDAYS_BASE_PATH}/${id}/close`,
    {
      method: "POST",
      body: { closing_notes: normalizedNotes },
    },
  );
  return response.workday;
}
