import { fetchEventSource } from "@microsoft/fetch-event-source";
import { getDesktopAuthHeaders } from "@/lib/desktop-auth";
import { resetAuthSessionQuery } from "@/api/auth";
import { type ErrorResponse, FetchError } from "@/api/orval-mutator/custom-fetch";

type SseStreamOptions<TData> = {
  body?: object;
  method?: string;
  headers?: Record<string, string>;
  onConnect?: (response: Response) => void;
  onHttpError?: (error: FetchError<ErrorResponse>) => void;
  onMessage: (event: { event: string; data: TData | null }) => void;
  onError?: (error: Error) => void;
  onClose?: () => void;
};

export function createSseStream<TData>(
  url: URL | string,
  { body, method = "POST", headers = {}, onConnect, onHttpError, onMessage, onError, onClose }: SseStreamOptions<TData>
): AbortController {
  const abortController = new AbortController();

  fetchEventSource(new Request(url), {
    method,
    headers: {
      "Content-Type": "application/json",
      ...getDesktopAuthHeaders(),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
    signal: abortController.signal,

    async onopen(response) {
      if (response.ok) {
        onConnect?.(response);
        return;
      }

      if (response.status === 401) {
        resetAuthSessionQuery();
        abortController.abort();
        return;
      }

      const fallbackMessage = response.statusText || `HTTP_${response.status}`;
      const responseBody: Partial<ErrorResponse> | null = await response.json().catch(() => null);
      if (abortController.signal.aborted) return;

      if (responseBody?.error_code && typeof responseBody.message === "string") {
        const fetchError = new FetchError(response.status, {
          error_code: responseBody.error_code,
          message: responseBody.message,
        });
        onHttpError?.(fetchError);
        if (abortController.signal.aborted) {
          // no need to pass error to onerror
          return;
        }
      }
      throw new Error(fallbackMessage);
    },

    onmessage(event) {
      let data: TData | null;

      try {
        if (event.data.length) {
          data = JSON.parse(event.data);
        } else {
          data = null;
        }
      } catch (error) {
        console.error(
          `\
Failed to parse SSE message
message type: ${event.event}
message data: ${event.data}`,
          error
        );
        onError?.(error instanceof Error ? error : new Error("Failed to parse SSE message"));
        return;
      }

      if (event.event.length === 0 && data === null) {
        // keepalive message
        return;
      }
      onMessage({ event: event.event, data });
    },

    onerror(error) {
      onError?.(error instanceof Error ? error : new Error("SSE connection error"));
      console.error(error);
    },

    onclose() {
      // Only triggers when the server closed the SSE stream
      onClose?.();
    },
  });

  return abortController;
}
