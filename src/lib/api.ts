/**
 * Shared HTTP client for communicating with the Express API (/api/v1/*).
 * Always includes credentials so the httpOnly "kenean.sid" cookie is sent
 * on same-origin and proxied local requests.
 */

export class ApiError extends Error {
  public readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export interface AuthUser {
  id: number;
  username: string;
  full_name: string;
}

type UnauthorizedListener = () => void;

const unauthorizedListeners = new Set<UnauthorizedListener>();

export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

function notifyUnauthorized(): void {
  for (const listener of unauthorizedListeners) {
    listener();
  }
}

export interface RequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
  /**
   * When true, a 401 response will not trigger global session expiration listeners
   * (useful for initial session restoration and login attempts).
   */
  skipUnauthorizedHandler?: boolean;
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const { body, headers, skipUnauthorizedHandler = false, ...rest } = options;

  const requestHeaders = new Headers(headers);
  if (!requestHeaders.has("Accept")) {
    requestHeaders.set("Accept", "application/json");
  }

  let serializedBody: BodyInit | undefined;
  if (body !== undefined) {
    if (!requestHeaders.has("Content-Type")) {
      requestHeaders.set("Content-Type", "application/json");
    }
    serializedBody = JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...rest,
      headers: requestHeaders,
      body: serializedBody,
      credentials: "include",
    });
  } catch {
    throw new ApiError(
      "Network error: unable to reach the server. Check your connection.",
      0,
    );
  }

  if (response.status === 204) {
    return undefined as T;
  }

  let payload: unknown = null;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    if (response.status === 401 && !skipUnauthorizedHandler) {
      notifyUnauthorized();
    }

    const errorMessage =
      typeof payload === "object" &&
      payload !== null &&
      "error" in payload &&
      typeof (payload as { error: unknown }).error === "string"
        ? (payload as { error: string }).error
        : `Request failed with status ${response.status}`;

    throw new ApiError(errorMessage, response.status);
  }

  return payload as T;
}

function extractAuthUser(payload: unknown): AuthUser {
  if (typeof payload === "object" && payload !== null) {
    const candidate =
      "user" in payload &&
      typeof (payload as { user: unknown }).user === "object"
        ? (payload as { user: Record<string, unknown> }).user
        : (payload as Record<string, unknown>);

    if (
      candidate &&
      typeof candidate.id === "number" &&
      typeof candidate.username === "string" &&
      typeof candidate.full_name === "string"
    ) {
      return {
        id: candidate.id,
        username: candidate.username,
        full_name: candidate.full_name,
      };
    }
  }

  throw new ApiError("Unexpected authentication response from server.", 500);
}

export const authApi = {
  async me(): Promise<AuthUser> {
    const payload = await apiRequest<unknown>("/api/v1/auth/me", {
      method: "GET",
      skipUnauthorizedHandler: true,
    });
    return extractAuthUser(payload);
  },

  async login(username: string, password: string): Promise<AuthUser> {
    const payload = await apiRequest<unknown>("/api/v1/auth/login", {
      method: "POST",
      body: { username, password },
      skipUnauthorizedHandler: true,
    });
    return extractAuthUser(payload);
  },

  async logout(): Promise<void> {
    await apiRequest<unknown>("/api/v1/auth/logout", {
      method: "POST",
      skipUnauthorizedHandler: true,
    });
  },
};
