/**
 * Minimal Web Platform typings for the subset packages/db uses.
 *
 * The package compiles with `types: []` and no DOM lib. At runtime these
 * globals come from Cloudflare Workers in production and Node >= 20 in tests.
 */
declare class TextEncoder {
  encode(input?: string): Uint8Array;
}

declare class TextDecoder {
  decode(input?: Uint8Array, options?: { fatal?: boolean }): string;
}

declare const crypto: {
  readonly subtle: {
    digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer>;
  };
  randomUUID(): string;
};

declare function btoa(data: string): string;
declare function atob(data: string): string;
