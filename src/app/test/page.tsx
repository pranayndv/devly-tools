"use client";

import { useState } from "react";

// ============================================================
// BASE64 → BYTES
// ============================================================

function base64ToBytes(value: string): Uint8Array {
  const cleaned = value.trim();

  if (!cleaned) {
    throw new Error("Base64 value is empty.");
  }

  try {
    const binary = atob(cleaned);

    const bytes = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    return bytes;
  } catch {
    throw new Error("Invalid Base64 value.");
  }
}

// ============================================================
// BYTES → BASE64
// ============================================================

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";

  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }

  return btoa(binary);
}

// ============================================================
// UINT8ARRAY → ARRAYBUFFER
// Fixes newer TypeScript DOM BufferSource errors
// ============================================================

function toArrayBuffer(
  bytes: Uint8Array
): ArrayBuffer {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
}

// ============================================================
// AES-GCM TOOL
// ============================================================

export default function AESGCMTool() {
  const [text, setText] = useState(
    `{
  "name": "John Doe",
  "email": "john@example.com",
  "role": "admin"
}`
  );

  const [key, setKey] = useState("");
  const [iv, setIv] = useState("");
  const [ciphertext, setCiphertext] = useState("");
  const [authTag, setAuthTag] = useState("");
  const [encryptedPayload, setEncryptedPayload] =
    useState("");

  const [decryptKey, setDecryptKey] =
    useState("");

  const [decryptPayload, setDecryptPayload] =
    useState("");

  const [decryptedText, setDecryptedText] =
    useState("");

  const [error, setError] = useState("");

  // ============================================================
  // ENCRYPT
  // ============================================================

  const encrypt = async () => {
    try {
      setError("");

      setKey("");
      setIv("");
      setCiphertext("");
      setAuthTag("");
      setEncryptedPayload("");
      setDecryptedText("");

      // Generate AES-256 key
      const cryptoKey =
        await crypto.subtle.generateKey(
          {
            name: "AES-GCM",
            length: 256,
          },
          true,
          ["encrypt", "decrypt"]
        );

      // Export key
      const rawKey =
        await crypto.subtle.exportKey(
          "raw",
          cryptoKey
        );

      const keyBytes =
        new Uint8Array(rawKey);

      // Generate 12-byte GCM IV
      const ivBytes =
        crypto.getRandomValues(
          new Uint8Array(12)
        );

      // Convert plaintext to UTF-8
      const plaintextBytes =
        new TextEncoder().encode(text);

      // Encrypt
      //
      // Web Crypto returns:
      //
      // Ciphertext + Authentication Tag
      //

      const encryptedBuffer =
        await crypto.subtle.encrypt(
          {
            name: "AES-GCM",
            iv: toArrayBuffer(ivBytes),
            tagLength: 128,
          },
          cryptoKey,
          toArrayBuffer(plaintextBytes)
        );

      const encryptedBytes =
        new Uint8Array(encryptedBuffer);

      // Last 16 bytes = authentication tag
      const AUTH_TAG_LENGTH = 16;

      if (
        encryptedBytes.length <
        AUTH_TAG_LENGTH
      ) {
        throw new Error(
          "Invalid AES-GCM encryption result."
        );
      }

      const ciphertextBytes =
        encryptedBytes.slice(
          0,
          encryptedBytes.length -
            AUTH_TAG_LENGTH
        );

      const authTagBytes =
        encryptedBytes.slice(
          encryptedBytes.length -
            AUTH_TAG_LENGTH
        );

      // ========================================================
      // CREATE:
      //
      // IV + Ciphertext + Authentication Tag
      // ========================================================

      const combined =
        new Uint8Array(
          ivBytes.length +
            ciphertextBytes.length +
            authTagBytes.length
        );

      combined.set(ivBytes, 0);

      combined.set(
        ciphertextBytes,
        ivBytes.length
      );

      combined.set(
        authTagBytes,
        ivBytes.length +
          ciphertextBytes.length
      );

      // ========================================================
      // BASE64
      // ========================================================

      const keyBase64 =
        bytesToBase64(keyBytes);

      const ivBase64 =
        bytesToBase64(ivBytes);

      const ciphertextBase64 =
        bytesToBase64(
          ciphertextBytes
        );

      const authTagBase64 =
        bytesToBase64(
          authTagBytes
        );

      const payloadBase64 =
        bytesToBase64(combined);

      // ========================================================
      // OUTPUT
      // ========================================================

      setKey(keyBase64);
      setIv(ivBase64);
      setCiphertext(
        ciphertextBase64
      );
      setAuthTag(
        authTagBase64
      );
      setEncryptedPayload(
        payloadBase64
      );

      // Automatically put values into decrypt section
      setDecryptKey(keyBase64);
      setDecryptPayload(
        payloadBase64
      );

    } catch (err) {
      console.error(err);

      setError(
        err instanceof Error
          ? err.message
          : "Encryption failed."
      );
    }
  };

  // ============================================================
  // DECRYPT
  // ============================================================

  const decrypt = async () => {
    try {
      setError("");
      setDecryptedText("");

      if (!decryptKey.trim()) {
        throw new Error(
          "Enter the AES-256 key."
        );
      }

      if (!decryptPayload.trim()) {
        throw new Error(
          "Enter the encrypted payload."
        );
      }

      // ========================================================
      // DECODE KEY
      // ========================================================

      const keyBytes =
        base64ToBytes(decryptKey);

      // AES-256 = 32 bytes

      if (keyBytes.length !== 32) {
        throw new Error(
          `Invalid AES-256 key. Expected 32 bytes, received ${keyBytes.length} bytes.`
        );
      }

      // ========================================================
      // DECODE PAYLOAD
      // ========================================================

      const payloadBytes =
        base64ToBytes(
          decryptPayload
        );

      /*
       * Payload:
       *
       * [12 byte IV]
       * [ciphertext]
       * [16 byte authentication tag]
       */

      const IV_LENGTH = 12;
      const TAG_LENGTH = 16;

      if (
        payloadBytes.length <=
        IV_LENGTH + TAG_LENGTH
      ) {
        throw new Error(
          "Encrypted payload is too short."
        );
      }

      // ========================================================
      // EXTRACT IV
      // ========================================================

      const ivBytes =
        payloadBytes.slice(
          0,
          IV_LENGTH
        );

      // ========================================================
      // EXTRACT CIPHERTEXT + TAG
      //
      // Web Crypto wants:
      //
      // Ciphertext + Auth Tag
      // ========================================================

      const encryptedBytes =
        payloadBytes.slice(
          IV_LENGTH
        );

      // ========================================================
      // IMPORT AES KEY
      // ========================================================

      const cryptoKey =
        await crypto.subtle.importKey(
          "raw",
          toArrayBuffer(keyBytes),
          {
            name: "AES-GCM",
          },
          false,
          ["decrypt"]
        );

      // ========================================================
      // DECRYPT
      // ========================================================

      const decryptedBuffer =
        await crypto.subtle.decrypt(
          {
            name: "AES-GCM",
            iv: toArrayBuffer(ivBytes),
            tagLength: 128,
          },
          cryptoKey,
          toArrayBuffer(
            encryptedBytes
          )
        );

      // ========================================================
      // BYTES → UTF-8 TEXT
      // ========================================================

      const decrypted =
        new TextDecoder().decode(
          decryptedBuffer
        );

      // ========================================================
      // OPTIONAL JSON FORMATTING
      // ========================================================

      try {
        const parsed =
          JSON.parse(decrypted);

        setDecryptedText(
          JSON.stringify(
            parsed,
            null,
            2
          )
        );
      } catch {
        // If plaintext isn't JSON,
        // show it as normal text.
        setDecryptedText(
          decrypted
        );
      }

    } catch (err) {
      console.error(err);

      setError(
        err instanceof Error
          ? err.message
          : "Decryption failed. Check key and payload."
      );
    }
  };

  // ============================================================
  // UI
  // ============================================================

  return (
    <main className="min-h-screen bg-[#08090c] p-6 text-white">
      <div className="mx-auto max-w-5xl">

        <h1 className="text-2xl font-semibold">
          AES-256-GCM Tool
        </h1>

        <p className="mt-1 text-sm text-neutral-500">
          Encrypt and decrypt Base64 AES-GCM
          payloads.
        </p>

        {/* ================================================== */}
        {/* ENCRYPTION */}
        {/* ================================================== */}

        <section className="mt-8">

          <div className="mb-4">
            <h2 className="text-lg font-medium">
              Encryption
            </h2>

            <p className="text-xs text-neutral-600">
              AES-256-GCM automatically generates
              a random 12-byte IV.
            </p>
          </div>

          <label className="mb-2 block text-xs text-neutral-500">
            Plain Text
          </label>

          <textarea
            value={text}
            onChange={(e) =>
              setText(e.target.value)
            }
            className="
              h-40
              w-full
              resize-none
              rounded-xl
              border
              border-white/[0.08]
              bg-black/30
              p-4
              font-mono
              text-sm
              outline-none
              focus:border-violet-500/50
            "
          />

          <button
            onClick={encrypt}
            className="
              mt-4
              w-full
              rounded-xl
              bg-violet-500
              px-5
              py-3
              text-sm
              font-medium
              hover:bg-violet-400
            "
          >
            Encrypt Text
          </button>

        </section>

        {/* ================================================== */}
        {/* ENCRYPTION OUTPUT */}
        {/* ================================================== */}

        <section className="mt-8 space-y-4">

          <Output
            title="AES-256 Key"
            value={key}
          />

          <Output
            title="Nonce / IV"
            value={iv}
          />

          <Output
            title="Ciphertext"
            value={ciphertext}
          />

          <Output
            title="Authentication Tag"
            value={authTag}
          />

          <Output
            title="Combined Encrypted Payload"
            value={encryptedPayload}
          />

        </section>

        {/* ================================================== */}
        {/* DECRYPTION */}
        {/* ================================================== */}

        <section className="mt-12">

          <div className="mb-4">
            <h2 className="text-lg font-medium">
              Decryption
            </h2>

            <p className="text-xs text-neutral-600">
              Payload format:
              IV + Ciphertext + Authentication Tag
            </p>
          </div>

          {/* KEY */}

          <label className="mb-2 block text-xs text-neutral-500">
            AES-256 Key
          </label>

          <textarea
            value={decryptKey}
            onChange={(e) =>
              setDecryptKey(
                e.target.value
              )
            }
            placeholder="Paste Base64 AES-256 key..."
            className="
              h-24
              w-full
              resize-none
              rounded-xl
              border
              border-white/[0.08]
              bg-black/30
              p-4
              font-mono
              text-xs
              text-emerald-300
              outline-none
              focus:border-violet-500/50
            "
          />

          {/* PAYLOAD */}

          <label className="mb-2 mt-4 block text-xs text-neutral-500">
            Encrypted Payload
          </label>

          <textarea
            value={decryptPayload}
            onChange={(e) =>
              setDecryptPayload(
                e.target.value
              )
            }
            placeholder="Paste Base64 encrypted payload..."
            className="
              h-36
              w-full
              resize-none
              rounded-xl
              border
              border-white/[0.08]
              bg-black/30
              p-4
              font-mono
              text-xs
              text-emerald-300
              outline-none
              focus:border-violet-500/50
            "
          />

          <button
            onClick={decrypt}
            className="
              mt-4
              w-full
              rounded-xl
              border
              border-emerald-400/20
              bg-emerald-500/10
              px-5
              py-3
              text-sm
              font-medium
              text-emerald-300
              hover:bg-emerald-500/20
            "
          >
            Decrypt Payload
          </button>

        </section>

        {/* ================================================== */}
        {/* ERROR */}
        {/* ================================================== */}

        {error && (
          <div
            className="
              mt-6
              rounded-xl
              border
              border-red-500/20
              bg-red-500/5
              p-4
              text-sm
              text-red-300
            "
          >
            {error}
          </div>
        )}

        {/* ================================================== */}
        {/* DECRYPTED */}
        {/* ================================================== */}

        <section className="mt-6">

          <label className="mb-2 block text-xs text-neutral-500">
            Decrypted Payload
          </label>

          <pre
            className="
              min-h-[160px]
              whitespace-pre-wrap
              break-all
              rounded-xl
              border
              border-white/[0.08]
              bg-black/30
              p-4
              font-mono
              text-sm
              text-emerald-300
            "
          >
            {decryptedText || "—"}
          </pre>

        </section>

      </div>
    </main>
  );
}

// ============================================================
// OUTPUT COMPONENT
// ============================================================

function Output({
  title,
  value,
}: {
  title: string;
  value: string;
}) {
  return (
    <div>

      <label className="mb-2 block text-xs text-neutral-500">
        {title}
      </label>

      <div
        className="
          min-h-[52px]
          rounded-xl
          border
          border-white/[0.08]
          bg-black/30
          p-4
        "
      >
        <code className="block break-all font-mono text-xs text-emerald-300">
          {value || "—"}
        </code>
      </div>

    </div>
  );
}