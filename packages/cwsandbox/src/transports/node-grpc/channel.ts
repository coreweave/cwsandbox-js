// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import {
  CallCredentials,
  ChannelCredentials,
  type ClientOptions,
  InterceptingCall,
  type Interceptor,
  Metadata,
  status,
} from "@grpc/grpc-js";
import { GrpcTransport } from "@protobuf-ts/grpc-transport";

import { CWSandboxConfigurationError } from "../../errors.js";
import { apiKeyAuth, isAuthStrategy, resolveAuthStrategyHeaders } from "../../internal/auth.js";
import { DEFAULT_GRPC_MAX_MESSAGE_LENGTH_BYTES } from "../../internal/file-limits.js";
import type { SandboxAuth, SandboxAuthStrategy } from "../../public/auth.js";
import { DiscoveryServiceClient } from "./generated/coreweave/sandbox/v1/discovery.client.js";
import { NetworkConfigServiceClient } from "./generated/coreweave/sandbox/v1/network_config.client.js";
import { SandboxServiceClient } from "./generated/coreweave/sandbox/v1/sandbox.client.js";
import { SettingsServiceClient } from "./generated/coreweave/sandbox/v1/settings.client.js";
import { VolumeServiceClient } from "./generated/coreweave/sandbox/v1/volume.client.js";

/**
 * HTTP/2 receive window per stream and per connection. grpc-js defaults to
 * 64 KiB and does not grow it, which caps a stream at 64 KiB per round trip
 * (about 0.5 MiB/s at 125 ms). Large `files.readStream` reads then drain
 * slower than the sandbox produces and the server can drop output
 * (`CWSandboxStreamTruncatedError`). Python's gRPC core grows its window
 * automatically, so it does not hit this.
 */
const HTTP2_FLOW_CONTROL_WINDOW_BYTES = 16 * 1024 * 1024;

/** Match Python `_default_channel_options` (default grpc-js limit is only 4 MiB). */
export const GRPC_CLIENT_OPTIONS: ClientOptions = {
  "grpc.max_receive_message_length": DEFAULT_GRPC_MAX_MESSAGE_LENGTH_BYTES,
  "grpc.max_send_message_length": DEFAULT_GRPC_MAX_MESSAGE_LENGTH_BYTES,
  "grpc-node.flow_control_window": HTTP2_FLOW_CONTROL_WINDOW_BYTES,
};

export interface GrpcClientOptions {
  readonly apiKey?: string;
  /** Takes precedence over `apiKey`. */
  readonly auth?: SandboxAuth;
  readonly baseUrl: string;
}

export interface GrpcClients {
  readonly client: SandboxServiceClient;
  readonly discoveryClient: DiscoveryServiceClient;
  readonly networkConfigClient: NetworkConfigServiceClient;
  readonly settingsClient: SettingsServiceClient;
  readonly volumeClient: VolumeServiceClient;
}

export function createGrpcClients(options: GrpcClientOptions): GrpcClients {
  const target = parseGrpcTarget(options.baseUrl);
  const auth = toSandboxAuth(options);
  const transport = new GrpcTransport({
    channelCredentials: target.secure
      ? ChannelCredentials.createSsl()
      : ChannelCredentials.createInsecure(),
    host: target.host,
    ...(isAuthStrategy(auth)
      ? {
          clientOptions: { ...GRPC_CLIENT_OPTIONS, interceptors: [authStrategyInterceptor(auth)] },
        }
      : { clientOptions: GRPC_CLIENT_OPTIONS, meta: { ...auth } }),
  });

  return {
    client: new SandboxServiceClient(transport),
    discoveryClient: new DiscoveryServiceClient(transport),
    networkConfigClient: new NetworkConfigServiceClient(transport),
    settingsClient: new SettingsServiceClient(transport),
    volumeClient: new VolumeServiceClient(transport),
  };
}

function toSandboxAuth(options: GrpcClientOptions): SandboxAuth {
  if (options.auth !== undefined) {
    return options.auth;
  }

  if (options.apiKey !== undefined) {
    return apiKeyAuth(options.apiKey);
  }

  throw new CWSandboxConfigurationError("CWSandbox auth or API key is required.");
}

/**
 * Asks the strategy for headers on every gateway call, unary or streaming.
 * grpc-js runs per-call credentials before the call starts and honors the
 * call's deadline and cancellation meanwhile. A failure ends the call with
 * UNAUTHENTICATED, which maps to `CWSandboxAuthenticationError`.
 */
function authStrategyInterceptor(strategy: SandboxAuthStrategy): Interceptor {
  const credentials = CallCredentials.createFromMetadataGenerator((_options, callback) => {
    void resolveAuthStrategyHeaders(strategy)
      .then((headers) => {
        const metadata = new Metadata();
        for (const [name, value] of Object.entries(headers)) {
          metadata.set(name, value);
        }
        return metadata;
      })
      .then(
        (metadata) => {
          callback(null, metadata);
        },
        (error: unknown) => {
          const reason = error instanceof Error ? error.message : String(error);
          callback(
            Object.assign(new Error(`Auth strategy failed: ${reason}`), {
              code: status.UNAUTHENTICATED,
            }),
          );
        },
      );
  });

  return (options, nextCall) => new InterceptingCall(nextCall({ ...options, credentials }));
}

interface GrpcTarget {
  readonly host: string;
  readonly secure: boolean;
}

function parseGrpcTarget(baseUrl: string): GrpcTarget {
  const url = parseBaseUrl(baseUrl);

  if (url.protocol === "https:") {
    return { host: url.host, secure: true };
  }

  if (url.protocol === "http:") {
    return { host: url.host, secure: false };
  }

  throw new CWSandboxConfigurationError(`Unsupported CWSandbox base URL protocol: ${url.protocol}`);
}

function parseBaseUrl(baseUrl: string): URL {
  try {
    return new URL(baseUrl);
  } catch (error) {
    throw new CWSandboxConfigurationError(`Invalid CWSandbox base URL: ${baseUrl}`, {
      cause: error,
    });
  }
}
