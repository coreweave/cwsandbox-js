// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { DEFAULT_LIST_ALL_TIMEOUT_MS, MAX_LIST_ALL_PAGES } from "../defaults.js";
import { CWSandboxTimeoutError, CWSandboxTransportError } from "../errors.js";
import {
  DEFAULT_POLL_RETRY_BUDGET_MS,
  retryTransientRpc,
} from "../internal/retry-transient-rpc.js";
import type { RequestOptions } from "../public/common.js";

export interface PageRequest {
  readonly pageToken?: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs: number;
}

export interface Page<TItem> {
  readonly items: readonly TItem[];
  readonly nextPageToken?: string | undefined;
}

/**
 * Follow page tokens to the last page. `timeoutMs` bounds the whole
 * collection (default 300s), and each page retries transient errors.
 */
export async function collectAllPages<TItem>(
  operation: string,
  options: RequestOptions,
  fetchPage: (request: PageRequest) => Promise<Page<TItem>>,
): Promise<TItem[]> {
  const deadline = Date.now() + (options.timeoutMs ?? DEFAULT_LIST_ALL_TIMEOUT_MS);
  const seenTokens = new Set<string>();
  const items: TItem[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < MAX_LIST_ALL_PAGES; page += 1) {
    options.signal?.throwIfAborted();

    const result = await retryTransientRpc(
      async () => {
        const timeoutMs = deadline - Date.now();
        if (timeoutMs <= 0) {
          throw new CWSandboxTimeoutError(`${operation} timed out during pagination.`, {
            operation,
          });
        }
        return fetchPage({
          timeoutMs,
          ...(pageToken === undefined ? {} : { pageToken }),
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        });
      },
      {
        budgetMs: DEFAULT_POLL_RETRY_BUDGET_MS,
        deadline,
        nonRetryable: [CWSandboxTimeoutError],
        operation,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      },
    );

    items.push(...result.items);

    const nextPageToken = result.nextPageToken;
    if (nextPageToken === undefined || nextPageToken === "") {
      return items;
    }
    if (seenTokens.has(nextPageToken)) {
      throw new CWSandboxTransportError(
        `${operation} pagination loop detected: repeated page token.`,
        { operation },
      );
    }
    seenTokens.add(nextPageToken);
    pageToken = nextPageToken;
  }

  throw new CWSandboxTransportError(
    `${operation} pagination exceeded ${MAX_LIST_ALL_PAGES} pages.`,
    {
      operation,
    },
  );
}
