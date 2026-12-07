import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  NoiseNKInitiator,
  YamuxClient,
  formatPubKeyFingerprint,
  type BinaryTransport,
} from '../../../src/shared/relay/index';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const daemonDir = path.resolve(__dirname, '../../../../VerdorDaemon');
const daemonGoMod = path.join(daemonDir, 'go.mod');

function canRunGoDaemonInterop(): boolean {
  if (!fs.existsSync(daemonGoMod)) {
    return false;
  }
  const res = spawnSync('go', ['version'], { stdio: 'ignore' });
  return res.status === 0;
}

const HAS_GO_DAEMON = canRunGoDaemonInterop();

// 极简临时 Go 互通助手源码：直接调用与 VerdorDaemon 完全相同的 flynn/noise + hashicorp/yamux + coder/websocket。
const GO_INTEROP_SERVER_SOURCE = String.raw`package main

import (
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"github.com/flynn/noise"
	"github.com/hashicorp/yamux"
)

const (
	noisePrologue       = "verdor-relay-v1"
	noiseMaxPlainBytes  = 65519
	noiseWSReadLimit    = 128 * 1024
	yamuxMaxWindowBytes = 8 * 1024 * 1024
)

type noiseConn struct {
	ws         *websocket.Conn
	ctx        context.Context
	cancel     context.CancelFunc
	sendCS     *noise.CipherState
	recvCS     *noise.CipherState
	readMu     sync.Mutex
	readBuf    []byte
	writeMu    sync.Mutex
	closed     atomic.Bool
	tamperOnce atomic.Bool
}

func (c *noiseConn) Read(p []byte) (int, error) {
	c.readMu.Lock()
	defer c.readMu.Unlock()
	for len(c.readBuf) == 0 {
		typ, payload, err := c.ws.Read(c.ctx)
		if err != nil {
			return 0, err
		}
		if typ != websocket.MessageBinary {
			return 0, errors.New("expected binary frame")
		}
		pt, err := c.recvCS.Decrypt(nil, nil, payload)
		if err != nil {
			return 0, err
		}
		if len(pt) > 0 {
			c.readBuf = pt
		}
	}
	n := copy(p, c.readBuf)
	if n == len(c.readBuf) {
		c.readBuf = nil
	} else {
		c.readBuf = c.readBuf[n:]
	}
	return n, nil
}

func (c *noiseConn) Write(p []byte) (int, error) {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	total := 0
	for len(p) > 0 {
		n := len(p)
		if n > noiseMaxPlainBytes {
			n = noiseMaxPlainBytes
		}
		ct, err := c.sendCS.Encrypt(nil, nil, p[:n])
		if err != nil {
			return total, err
		}
		if c.tamperOnce.CompareAndSwap(true, false) && len(ct) > 0 {
			ct[0] ^= 0x01
		}
		if err := c.ws.Write(c.ctx, websocket.MessageBinary, ct); err != nil {
			return total, err
		}
		total += n
		p = p[n:]
	}
	return total, nil
}

func (c *noiseConn) Close() error {
	if c.closed.CompareAndSwap(false, true) {
		c.cancel()
		return c.ws.CloseNow()
	}
	return nil
}

type dummyAddr string

func (a dummyAddr) Network() string { return "noise-ws" }
func (a dummyAddr) String() string  { return string(a) }

func (c *noiseConn) LocalAddr() net.Addr                { return dummyAddr("go-responder") }
func (c *noiseConn) RemoteAddr() net.Addr               { return dummyAddr("ts-initiator") }
func (c *noiseConn) SetDeadline(_ time.Time) error      { return nil }
func (c *noiseConn) SetReadDeadline(_ time.Time) error  { return nil }
func (c *noiseConn) SetWriteDeadline(_ time.Time) error { return nil }

func main() {
	privKey, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		panic(err)
	}
	privBytes := privKey.Bytes()
	pubBytes := privKey.PublicKey().Bytes()
	sum := sha256.Sum256(pubBytes)
	fpHex := strings.ToUpper(hex.EncodeToString(sum[:4]))
	fp := fpHex[:4] + "-" + fpHex[4:]

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		panic(err)
	}
	defer ln.Close()

	cs := noise.NewCipherSuite(noise.DH25519, noise.CipherChaChaPoly, noise.HashSHA256)

	mux := http.NewServeMux()
	mux.HandleFunc("/relay", func(w http.ResponseWriter, r *http.Request) {
		ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{
			InsecureSkipVerify: true,
		})
		if err != nil {
			return
		}
		defer ws.CloseNow()
		ws.SetReadLimit(noiseWSReadLimit)

		hs, err := noise.NewHandshakeState(noise.Config{
			CipherSuite: cs,
			Random:      rand.Reader,
			Pattern:     noise.HandshakeNK,
			Initiator:   false,
			Prologue:    []byte(noisePrologue),
			StaticKeypair: noise.DHKey{
				Private: append([]byte(nil), privBytes...),
				Public:  append([]byte(nil), pubBytes...),
			},
		})
		if err != nil {
			return
		}

		typ, msg1, err := ws.Read(r.Context())
		if err != nil || typ != websocket.MessageBinary {
			return
		}
		if _, _, _, err := hs.ReadMessage(nil, msg1); err != nil {
			return
		}
		msg2, cs1, cs2, err := hs.WriteMessage(nil, nil)
		if err != nil {
			return
		}
		if err := ws.Write(r.Context(), websocket.MessageBinary, msg2); err != nil {
			return
		}

		cctx, cancel := context.WithCancel(context.Background())
		nc := &noiseConn{
			ws:     ws,
			ctx:    cctx,
			cancel: cancel,
			sendCS: cs2,
			recvCS: cs1,
		}
		if r.URL.Query().Get("tamper") == "1" {
			nc.tamperOnce.Store(true)
		}
		defer nc.Close()

		ycfg := yamux.DefaultConfig()
		ycfg.MaxStreamWindowSize = yamuxMaxWindowBytes
		ycfg.KeepAliveInterval = 15 * time.Second
		ycfg.EnableKeepAlive = true
		ycfg.LogOutput = io.Discard

		sess, err := yamux.Server(nc, ycfg)
		if err != nil {
			return
		}
		defer sess.Close()

		if r.URL.Query().Get("ping") == "1" {
			go func() {
				_, _ = sess.Ping()
			}()
		}

		for {
			stream, err := sess.AcceptStream()
			if err != nil {
				return
			}
			go func(s *yamux.Stream) {
				defer s.Close()
				_, _ = io.Copy(s, s)
			}(stream)
		}
	})

	srv := &http.Server{Handler: mux}
	go func() {
		_ = srv.Serve(ln)
	}()

	ready := map[string]string{
		"wsUrl":       "ws://" + ln.Addr().String() + "/relay",
		"pubKeyHex":   hex.EncodeToString(pubBytes),
		"fingerprint": fp,
	}
	line, _ := json.Marshal(ready)
	fmt.Println(string(line))
	os.Stdout.Sync()

	// 等待父进程关闭 stdin 时优雅退出
	_, _ = io.ReadAll(os.Stdin)
	_ = srv.Close()
}
`;

function connectNodeWebSocketTransport(url: string): Promise<BinaryTransport> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';

    const queue: Uint8Array[] = [];
    const waiters: Array<{
      resolve: (frame: Uint8Array | null) => void;
      reject: (err: Error) => void;
    }> = [];
    let closed = false;
    let fatalErr: Error | null = null;

    const finishWaiters = (err: Error | null) => {
      while (waiters.length > 0) {
        const w = waiters.shift()!;
        if (err) {
          w.reject(err);
        } else {
          w.resolve(null);
        }
      }
    };

    const transport: BinaryTransport = {
      async sendFrame(frame: Uint8Array) {
        if (closed || ws.readyState !== WebSocket.OPEN) {
          throw fatalErr ?? new Error('WebSocket is closed');
        }
        ws.send(frame);
      },
      recvFrame(): Promise<Uint8Array | null> {
        if (queue.length > 0) {
          return Promise.resolve(queue.shift()!);
        }
        if (fatalErr) {
          return Promise.reject(fatalErr);
        }
        if (closed) {
          return Promise.resolve(null);
        }
        return new Promise((res, rej) => {
          waiters.push({ resolve: res, reject: rej });
        });
      },
      close() {
        if (closed) return;
        closed = true;
        finishWaiters(null);
        try {
          ws.close();
        } catch {
          // ignore
        }
      },
    };

    let opened = false;

    ws.addEventListener('open', () => {
      opened = true;
      resolve(transport);
    });

    ws.addEventListener('message', (event) => {
      const data = event.data;
      if (!(data instanceof ArrayBuffer)) {
        fatalErr = new Error('unexpected non-binary WebSocket message');
        closed = true;
        finishWaiters(fatalErr);
        ws.close();
        return;
      }
      const bytes = new Uint8Array(data);
      const waiter = waiters.shift();
      if (waiter) {
        waiter.resolve(bytes);
      } else {
        queue.push(bytes);
      }
    });

    ws.addEventListener('error', () => {
      const err = new Error('WebSocket transport error');
      if (!opened) {
        reject(err);
        return;
      }
      if (!closed) {
        fatalErr = err;
        closed = true;
        finishWaiters(err);
      }
    });

    ws.addEventListener('close', () => {
      closed = true;
      finishWaiters(fatalErr);
    });
  });
}

describe.runIf(HAS_GO_DAEMON)('relay/go-daemon-interop (real flynn/noise + hashicorp/yamux)', () => {
  let tmpDir = '';
  let goProc: ReturnType<typeof spawn> | null = null;
  let wsUrl = '';
  let daemonPubKey = new Uint8Array(0);
  let daemonFingerprint = '';

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-relay-go-interop-'));
    const goFile = path.join(tmpDir, 'main.go');
    fs.writeFileSync(goFile, GO_INTEROP_SERVER_SOURCE, 'utf8');

    goProc = spawn('go', ['run', goFile], {
      cwd: daemonDir,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const readyLine = await new Promise<string>((resolve, reject) => {
      let stdoutBuf = '';
      let stderrBuf = '';
      const timer = setTimeout(() => {
        reject(new Error(`Go interop helper startup timed out. stderr=${stderrBuf}`));
      }, 15_000);

      goProc!.stdout!.on('data', (chunk: Buffer) => {
        stdoutBuf += chunk.toString('utf8');
        const idx = stdoutBuf.indexOf('\n');
        if (idx >= 0) {
          clearTimeout(timer);
          resolve(stdoutBuf.slice(0, idx).trim());
        }
      });
      goProc!.stderr!.on('data', (chunk: Buffer) => {
        stderrBuf += chunk.toString('utf8');
      });
      goProc!.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Go interop helper exited early (code=${code}). stderr=${stderrBuf}`));
      });
    });

    const parsed = JSON.parse(readyLine) as {
      wsUrl: string;
      pubKeyHex: string;
      fingerprint: string;
    };
    wsUrl = parsed.wsUrl;
    daemonPubKey = Uint8Array.from(Buffer.from(parsed.pubKeyHex, 'hex'));
    daemonFingerprint = parsed.fingerprint;
  });

  afterAll(async () => {
    if (goProc) {
      goProc.stdin?.end();
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          goProc?.kill('SIGKILL');
          resolve();
        }, 2_000);
        goProc!.once('exit', () => {
          clearTimeout(t);
          resolve();
        });
      });
      goProc = null;
    }
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('matches Go SHA-256 XXXX-XXXX fingerprint and echoes 4 concurrent 512 KiB streams over Noise NK + Yamux', async () => {
    expect(formatPubKeyFingerprint(daemonPubKey)).toBe(daemonFingerprint);

    const transport = await connectNodeWebSocketTransport(`${wsUrl}?ping=1`);
    const noiseSession = await NoiseNKInitiator.handshake(transport, daemonPubKey);
    const yamux = new YamuxClient(noiseSession, { keepAliveIntervalMs: 15_000 });

    try {
      // 验证双向 Ping 保活（Client -> Go Server ACK）
      const rtt = await yamux.ping();
      expect(rtt).toBeGreaterThanOrEqual(0);

      // 4 条并发流，每条 512 KiB（合计 2 MiB 双向密文，跨越多个 65519B Noise 帧与 Yamux 256KiB -> 8MiB 扩窗）
      const streamCount = 4;
      const payloadSize = 512 * 1024;
      const payloads = Array.from({ length: streamCount }, () =>
        new Uint8Array(crypto.randomBytes(payloadSize)),
      );

      await Promise.all(
        payloads.map(async (payload) => {
          const stream = await yamux.openStream();
          const readTask = stream.readAll();
          await stream.write(payload);
          await stream.closeWrite();
          const echoed = await readTask;

          expect(echoed.length).toBe(payload.length);
          const expectedHash = crypto.createHash('sha256').update(payload).digest('hex');
          const actualHash = crypto.createHash('sha256').update(echoed).digest('hex');
          expect(actualHash).toBe(expectedHash);
        }),
      );
    } finally {
      await yamux.close();
    }
  });

  it('rejects 1-byte tampered ciphertext frame from Go responder immediately', async () => {
    const transport = await connectNodeWebSocketTransport(`${wsUrl}?tamper=1`);
    const noiseSession = await NoiseNKInitiator.handshake(transport, daemonPubKey);
    const yamux = new YamuxClient(noiseSession, { keepAliveIntervalMs: 0 });

    try {
      const stream = await yamux.openStream();
      const readPromise = stream.readAll();
      await stream.write(new TextEncoder().encode('trigger-tampered-reply'));
      await stream.closeWrite();

      await expect(readPromise).rejects.toMatchObject({
        code: 'NOISE_DECRYPT_FAILED',
      });
      expect(noiseSession.closed).toBe(true);
      expect(yamux.closed).toBe(true);
    } finally {
      await yamux.close();
    }
  });

  it('replenishes recvWindow via WindowUpdate against real Go yamux when payload exceeds maxStreamWindowSize', async () => {
    const transport = await connectNodeWebSocketTransport(wsUrl);
    const noiseSession = await NoiseNKInitiator.handshake(transport, daemonPubKey);
    // 将客户端单流最大接收窗口收缩至 256 KiB，同时发送 640 KiB，强制双向触发多次 WindowUpdate 流控
    const yamux = new YamuxClient(noiseSession, {
      maxStreamWindowSize: 256 * 1024,
      keepAliveIntervalMs: 0,
    });

    try {
      const payload = new Uint8Array(crypto.randomBytes(640 * 1024));
      const stream = await yamux.openStream();
      const readTask = stream.readAll();
      await stream.write(payload);
      await stream.closeWrite();
      const echoed = await readTask;

      expect(echoed.length).toBe(payload.length);
      expect(crypto.createHash('sha256').update(echoed).digest('hex')).toBe(
        crypto.createHash('sha256').update(payload).digest('hex'),
      );
    } finally {
      await yamux.close();
    }
  });

  it('fails Noise NK handshake when client uses wrong remote static pubkey', async () => {
    const wrongPubKey = new Uint8Array(32).fill(0x99);
    const transport = await connectNodeWebSocketTransport(wsUrl);
    try {
      await expect(NoiseNKInitiator.handshake(transport, wrongPubKey)).rejects.toMatchObject({
        code: 'NOISE_HANDSHAKE_FAILED',
      });
    } finally {
      await transport.close();
    }
  });
});
