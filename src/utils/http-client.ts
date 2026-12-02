import { request, RequestOptions } from 'https';
import { request as httpRequest } from 'http';
import { URL } from 'url';
import { Logger, defaultLogger } from './logger';
import { safeUrl } from './redact';
import { AbortError, HttpError, NetworkError, TimeoutError } from '../errors';

/** Default timeout for every HTTP request made by the SDK (milliseconds). */
export const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Per-request options that control cancellation.
 */
export interface RequestControlOptions {
  /** Total request timeout in milliseconds. Defaults to the client's timeout (15s). `0` disables it. */
  timeout?: number;
  /** Abort the request when this signal fires. */
  signal?: AbortSignal;
}

/**
 * HTTP request options
 */
export interface HttpClientOptions extends RequestControlOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

/**
 * HTTP response
 */
export interface HttpClientResponse<T = unknown> {
  statusCode: number;
  statusMessage: string;
  headers: Record<string, string | string[] | undefined>;
  data: T;
}

/**
 * HTTP client using native Node.js modules (no runtime dependencies).
 *
 * - Every request has a total timeout (default 15s) and honours an optional AbortSignal.
 * - Non-2xx responses reject with `HttpError`; the response body is available on
 *   `error.data` but is never put in the message or logs.
 */
export class HttpClient {
  private logger: Logger;
  private defaultTimeout: number;

  constructor(logger?: Logger, defaultTimeout: number = DEFAULT_TIMEOUT_MS) {
    this.logger = logger || defaultLogger;
    this.defaultTimeout = defaultTimeout;
  }

  /**
   * Make HTTP/HTTPS request
   */
  async request<T = unknown>(
    url: string,
    options: HttpClientOptions = {}
  ): Promise<HttpClientResponse<T>> {
    return new Promise((resolve, reject) => {
      const timeoutMs = options.timeout ?? this.defaultTimeout;
      const signal = options.signal;
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      let onAbort: (() => void) | undefined;

      const cleanup = (): void => {
        if (timer) {
          clearTimeout(timer);
        }
        if (signal && onAbort) {
          signal.removeEventListener('abort', onAbort);
        }
      };
      const settle = (fn: () => void): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        fn();
      };

      if (signal?.aborted) {
        reject(new AbortError(signal.reason));
        return;
      }

      try {
        const urlObj = new URL(url);
        const isHttps = urlObj.protocol === 'https:';
        const requestModule = isHttps ? request : httpRequest;
        const method = options.method || 'GET';

        const requestOptions: RequestOptions = {
          hostname: urlObj.hostname,
          port: urlObj.port || (isHttps ? 443 : 80),
          path: urlObj.pathname + urlObj.search,
          method,
          headers: {
            ...options.headers,
          },
        };

        if (options.body) {
          requestOptions.headers = {
            ...requestOptions.headers,
            'Content-Length': Buffer.byteLength(options.body),
          };
        }

        this.logger.debug(`Making ${method} request to: ${safeUrl(url)}`);

        const req = requestModule(requestOptions, res => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', chunk => {
            data += chunk;
          });
          res.on('error', error => {
            settle(() => reject(new NetworkError(`Response error: ${error.message}`, error)));
          });
          res.on('end', () => {
            const statusCode = res.statusCode || 500;
            const statusMessage = res.statusMessage || 'Unknown';
            const parsed = this.parseResponse<T>(data, res.headers['content-type']);

            if (statusCode >= 200 && statusCode < 300) {
              this.logger.debug(`Request successful: ${statusCode}`);
              settle(() =>
                resolve({ statusCode, statusMessage, headers: res.headers, data: parsed })
              );
            } else {
              const error = new HttpError(statusCode, statusMessage, parsed);
              this.logger.debug(`Request failed: ${error.message}`);
              settle(() => reject(error));
            }
          });
        });

        req.on('error', error => {
          // Errors caused by our own destroy() are already settled.
          settle(() => reject(new NetworkError(`Request error: ${error.message}`, error)));
        });

        if (timeoutMs > 0) {
          timer = setTimeout(() => {
            settle(() => reject(new TimeoutError(timeoutMs)));
            req.destroy();
          }, timeoutMs);
          timer.unref?.();
        }

        if (signal) {
          onAbort = (): void => {
            settle(() => reject(new AbortError(signal.reason)));
            req.destroy();
          };
          signal.addEventListener('abort', onAbort, { once: true });
        }

        if (options.body) {
          req.write(options.body);
        }
        req.end();
      } catch (error) {
        const err = error instanceof Error ? error : new Error('Unknown error');
        settle(() => reject(new NetworkError(`Request setup error: ${err.message}`, err)));
      }
    });
  }

  /**
   * Make POST request
   */
  async post<T = unknown>(
    url: string,
    body?: string,
    headers?: Record<string, string>,
    control: RequestControlOptions = {}
  ): Promise<HttpClientResponse<T>> {
    return this.request<T>(url, { ...control, method: 'POST', headers, body });
  }

  /**
   * Make GET request
   */
  async get<T = unknown>(
    url: string,
    headers?: Record<string, string>,
    control: RequestControlOptions = {}
  ): Promise<HttpClientResponse<T>> {
    return this.request<T>(url, { ...control, method: 'GET', headers });
  }

  /**
   * Make DELETE request
   */
  async delete<T = unknown>(
    url: string,
    headers?: Record<string, string>,
    control: RequestControlOptions = {}
  ): Promise<HttpClientResponse<T>> {
    return this.request<T>(url, { ...control, method: 'DELETE', headers });
  }

  /**
   * Parse response data based on content type
   */
  private parseResponse<T>(data: string, contentType?: string | string[]): T {
    if (!data) {
      return {} as T;
    }

    const contentTypeStr = Array.isArray(contentType) ? contentType[0] : contentType;
    const looksLikeJson = data.trim().startsWith('{') || data.trim().startsWith('[');

    if ((contentTypeStr && contentTypeStr.includes('application/json')) || looksLikeJson) {
      try {
        return JSON.parse(data) as T;
      } catch {
        this.logger.debug('Response is not valid JSON, returning raw string');
      }
    }

    return data as unknown as T;
  }
}

/**
 * Default HTTP client instance
 */
export const defaultHttpClient = new HttpClient();
