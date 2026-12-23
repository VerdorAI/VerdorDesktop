/*
 * Verdor Pure Web SPA Opaque Origin Artifact Sandbox Shell (classic non-module script).
 *
 * Security invariants:
 * - Mounted inside <iframe sandbox="allow-scripts allow-forms allow-downloads"> (NO allow-same-origin -> Opaque Origin "null").
 * - Handshakes strictly with window.parent via URL fragment nonce (#nonce=...) and transferred MessagePort (single-use).
 * - Inserts dynamic <meta http-equiv="Content-Security-Policy"> as the FIRST child of <head> BEFORE mounting content,
 *   using `blob: data:` + optional 7 read-only HTTPS CDNs and NEVER `'self'` (which fails under Opaque Origin).
 * - Rewrites all relative ESM specifiers in JS files & inline <script type="module"> to deterministic bare specifiers
 *   `__verdor_vfs__/<resolvedPath>`, creates each JS Blob URL ONCE, and registers them in <script type="importmap">
 *   so arbitrary multi-hop and circular ESM graphs resolve with zero placeholder Blob leaks.
 * - Locks window.fetch, XMLHttpRequest.prototype.open, and navigator.sendBeacon via non-writable / non-configurable
 *   Object.defineProperty descriptors enforcing the 7-CDN GET/HEAD whitelist & offlineOnly toggle.
 */
(function () {
  'use strict';

  var DEFAULT_ALLOWED_CDN_HOSTS = [
    'fonts.googleapis.com',
    'fonts.gstatic.com',
    'cdn.jsdelivr.net',
    'unpkg.com',
    'cdnjs.cloudflare.com',
    'esm.sh',
    'esm.run',
  ];
  var VFS_BARE_PREFIX = '__verdor_vfs__/';

  function readFragmentNonce() {
    var rawHash = typeof window.location.hash === 'string' ? window.location.hash.replace(/^#/, '') : '';
    if (!rawHash) return '';
    var params = new URLSearchParams(rawHash);
    return (params.get('nonce') || '').trim();
  }

  var expectedNonce = readFragmentNonce();
  var activePort = null;
  var activeBlobUrls = [];
  var vfsMap = new Map();
  var currentEntryPath = 'index.html';
  var currentOfflineOnly = false;
  var currentAllowedCdnSet = new Set(DEFAULT_ALLOWED_CDN_HOSTS);
  var nativeFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
  var nativeXhrOpen =
    typeof XMLHttpRequest !== 'undefined' &&
    XMLHttpRequest.prototype &&
    typeof XMLHttpRequest.prototype.open === 'function'
      ? XMLHttpRequest.prototype.open
      : null;
  var networkShimsInstalled = false;

  function revokeAllBlobs() {
    for (var i = 0; i < activeBlobUrls.length; i += 1) {
      try {
        URL.revokeObjectURL(activeBlobUrls[i]);
      } catch (_err) {
        // ignore revoke errors
      }
    }
    activeBlobUrls = [];
    vfsMap.clear();
  }

  function normalizeVfsPath(rawPath, baseDir) {
    if (typeof rawPath !== 'string') return '';
    var cleaned = rawPath.split('?')[0].split('#')[0].replace(/\\/g, '/').trim();
    if (!cleaned) return '';
    var combined = cleaned.startsWith('/') ? cleaned.slice(1) : (baseDir ? baseDir + '/' + cleaned : cleaned);
    var parts = combined.split('/');
    var stack = [];
    for (var i = 0; i < parts.length; i += 1) {
      var seg = parts[i];
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        if (stack.length > 0) stack.pop();
        continue;
      }
      stack.push(seg);
    }
    return stack.join('/');
  }

  function dirnameOf(vfsPath) {
    var idx = vfsPath.lastIndexOf('/');
    return idx >= 0 ? vfsPath.slice(0, idx) : '';
  }

  function isRelativeAssetRef(raw) {
    if (typeof raw !== 'string') return false;
    var trimmed = raw.trim();
    if (!trimmed) return false;
    if (trimmed.startsWith('#') || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return false;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) || trimmed.startsWith('//')) return false;
    return true;
  }

  function buildOpaqueCsp(offlineOnly, allowedHosts) {
    var hosts = Array.isArray(allowedHosts) && allowedHosts.length > 0 ? allowedHosts : DEFAULT_ALLOWED_CDN_HOSTS;
    var cdnList = hosts
      .filter(function (h) {
        return typeof h === 'string' && /^[a-z0-9.-]+$/i.test(h);
      })
      .map(function (h) {
        return 'https://' + h.toLowerCase();
      })
      .join(' ');

    if (offlineOnly) {
      return [
        'default-src blob: data:',
        "script-src 'unsafe-inline' blob:",
        "style-src 'unsafe-inline' blob: data:",
        'img-src blob: data:',
        'font-src blob: data:',
        'media-src blob: data:',
        'connect-src blob: data:',
        "frame-src 'none'",
        "child-src 'none'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        'worker-src blob:',
      ].join('; ');
    }

    return [
      'default-src blob: data: ' + cdnList,
      "script-src 'unsafe-inline' blob: " + cdnList,
      "style-src 'unsafe-inline' blob: data: " + cdnList,
      'img-src blob: data: ' + cdnList,
      'font-src blob: data: ' + cdnList,
      'media-src blob: data:',
      'connect-src blob: data: ' + cdnList,
      "frame-src 'none'",
      "child-src 'none'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      'worker-src blob:',
    ].join('; ');
  }

  function insertHeadCspMeta(offlineOnly, allowedHosts) {
    var head = document.head || document.getElementsByTagName('head')[0];
    if (!head) return;
    var existing = head.querySelector('meta[http-equiv="Content-Security-Policy"]');
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
    var meta = document.createElement('meta');
    meta.setAttribute('http-equiv', 'Content-Security-Policy');
    meta.setAttribute('content', buildOpaqueCsp(offlineOnly, allowedHosts));
    if (head.firstChild) {
      head.insertBefore(meta, head.firstChild);
    } else {
      head.appendChild(meta);
    }
  }

  function postToHost(payload) {
    if (!activePort) return;
    try {
      activePort.postMessage(payload);
    } catch (_err) {
      // ignore closed port
    }
  }

  function evaluateExternalRequestPolicy(rawUrl, method) {
    var parsed;
    try {
      parsed = new URL(rawUrl);
    } catch (_e) {
      return { allowed: false, reason: 'disallowed_scheme', message: 'Blocked by artifact sandbox policy' };
    }

    if (parsed.protocol.toLowerCase() !== 'https:') {
      return { allowed: false, reason: 'disallowed_scheme', message: 'Blocked by artifact sandbox policy' };
    }
    if (currentOfflineOnly) {
      return { allowed: false, reason: 'offline_only', message: 'Blocked in offline-only artifact mode' };
    }
    if (method !== 'GET' && method !== 'HEAD') {
      return { allowed: false, reason: 'non_readonly_method', message: 'Only GET/HEAD allowed in artifact sandbox' };
    }
    var host = parsed.hostname.toLowerCase();
    var port = parsed.port;
    if (!currentAllowedCdnSet.has(host) || (port !== '' && port !== '443')) {
      return { allowed: false, reason: 'disallowed_host', message: 'Host blocked by artifact sandbox policy' };
    }
    return { allowed: true };
  }

  function lockProperty(target, propName, value) {
    if (!target) return;
    Object.defineProperty(target, propName, {
      value: value,
      writable: false,
      configurable: false,
    });
  }

  function installLockedNetworkShims() {
    if (networkShimsInstalled) return;
    networkShimsInstalled = true;

    function verdorArtifactFetch(input, init) {
      var rawUrl = '';
      var method = 'GET';
      if (typeof input === 'string') {
        rawUrl = input;
      } else if (input && typeof input.url === 'string') {
        rawUrl = input.url;
        if (input.method) method = String(input.method);
      }
      if (init && init.method) {
        method = String(init.method);
      }
      method = method.trim().toUpperCase() || 'GET';

      // Relative VFS resolution
      if (isRelativeAssetRef(rawUrl)) {
        if (method !== 'GET' && method !== 'HEAD') {
          postToHost({ type: 'verdor-artifact:blocked', url: rawUrl, method: method, reason: 'non_readonly_method' });
          return Promise.resolve(new Response('Method Not Allowed', { status: 405 }));
        }
        var targetPath = normalizeVfsPath(rawUrl, dirnameOf(currentEntryPath));
        var entry = vfsMap.get(targetPath);
        if (!entry) {
          return Promise.resolve(new Response('Not Found', { status: 404 }));
        }
        var body = method === 'HEAD' ? null : entry.bytes.slice(0);
        return Promise.resolve(
          new Response(body, {
            status: 200,
            headers: { 'Content-Type': entry.mimeType || 'application/octet-stream' },
          }),
        );
      }

      // Allow blob: / data: locally (read-only methods only)
      var lower = rawUrl.trim().toLowerCase();
      if (lower.startsWith('blob:') || lower.startsWith('data:')) {
        if (method !== 'GET' && method !== 'HEAD') {
          postToHost({ type: 'verdor-artifact:blocked', url: rawUrl, method: method, reason: 'non_readonly_method' });
          return Promise.reject(new TypeError('Only GET/HEAD allowed in artifact sandbox'));
        }
        if (nativeFetch) return nativeFetch(input, init);
        return Promise.reject(new TypeError('Fetch unavailable'));
      }

      // External URLs: strictly HTTPS 7-CDN whitelist + GET/HEAD + !offlineOnly
      var verdict = evaluateExternalRequestPolicy(rawUrl, method);
      if (!verdict.allowed) {
        postToHost({ type: 'verdor-artifact:blocked', url: rawUrl, method: method, reason: verdict.reason });
        return Promise.reject(new TypeError(verdict.message));
      }

      if (nativeFetch) return nativeFetch(input, init);
      return Promise.reject(new TypeError('Fetch unavailable'));
    }

    lockProperty(window, 'fetch', verdorArtifactFetch);

    if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype) {
      function verdorArtifactXhrOpen(method, url) {
        var normMethod = String(method == null ? 'GET' : method).trim().toUpperCase() || 'GET';
        var rawUrl = String(url == null ? '' : url).trim();

        if (normMethod !== 'GET' && normMethod !== 'HEAD') {
          postToHost({
            type: 'verdor-artifact:blocked',
            url: rawUrl,
            method: normMethod,
            reason: 'non_readonly_method',
          });
          throw new TypeError('Only GET/HEAD allowed in artifact sandbox');
        }

        if (isRelativeAssetRef(rawUrl)) {
          var vfsTarget = normalizeVfsPath(rawUrl, dirnameOf(currentEntryPath));
          var vfsEntry = vfsMap.get(vfsTarget);
          if (!vfsEntry || !vfsEntry.blobUrl) {
            postToHost({
              type: 'verdor-artifact:blocked',
              url: rawUrl,
              method: normMethod,
              reason: 'disallowed_host',
            });
            throw new TypeError('Blocked by artifact sandbox policy');
          }
          if (nativeXhrOpen) {
            var forwardedArgs = Array.prototype.slice.call(arguments);
            forwardedArgs[0] = normMethod;
            forwardedArgs[1] = vfsEntry.blobUrl;
            return nativeXhrOpen.apply(this, forwardedArgs);
          }
          return undefined;
        }

        var lowerUrl = rawUrl.toLowerCase();
        if (lowerUrl.startsWith('blob:') || lowerUrl.startsWith('data:')) {
          if (nativeXhrOpen) {
            return nativeXhrOpen.apply(this, arguments);
          }
          return undefined;
        }

        var verdict = evaluateExternalRequestPolicy(rawUrl, normMethod);
        if (!verdict.allowed) {
          postToHost({
            type: 'verdor-artifact:blocked',
            url: rawUrl,
            method: normMethod,
            reason: verdict.reason,
          });
          throw new TypeError(verdict.message);
        }

        if (nativeXhrOpen) {
          return nativeXhrOpen.apply(this, arguments);
        }
        return undefined;
      }

      lockProperty(XMLHttpRequest.prototype, 'open', verdorArtifactXhrOpen);
    }

    if (typeof navigator !== 'undefined' && navigator) {
      function verdorArtifactSendBeacon(url) {
        var rawUrl = url == null ? '' : String(url);
        postToHost({
          type: 'verdor-artifact:blocked',
          url: rawUrl,
          method: 'POST',
          reason: 'non_readonly_method',
        });
        return false;
      }

      if (typeof Navigator !== 'undefined' && Navigator.prototype) {
        try {
          lockProperty(Navigator.prototype, 'sendBeacon', verdorArtifactSendBeacon);
        } catch (_err) {
          // ignore if prototype property is non-configurable
        }
      }
      try {
        lockProperty(navigator, 'sendBeacon', verdorArtifactSendBeacon);
      } catch (_err) {
        // ignore if instance property is already locked via prototype
      }
    }
  }

  function isJavaScriptAsset(vfsPath, mimeType) {
    var lower = vfsPath.toLowerCase();
    var m = (mimeType || '').toLowerCase();
    return (
      lower.endsWith('.js') ||
      lower.endsWith('.mjs') ||
      m.indexOf('javascript') !== -1 ||
      m.indexOf('ecmascript') !== -1
    );
  }

  function resolveJsVfsTarget(spec, baseDir, jsPathSet) {
    if (!isRelativeAssetRef(spec)) return null;
    var resolved = normalizeVfsPath(spec, baseDir);
    if (!resolved) return null;
    if (jsPathSet.has(resolved)) return resolved;
    if (jsPathSet.has(resolved + '.js')) return resolved + '.js';
    if (jsPathSet.has(resolved + '.mjs')) return resolved + '.mjs';
    if (jsPathSet.has(resolved + '/index.js')) return resolved + '/index.js';
    if (jsPathSet.has(resolved + '/index.mjs')) return resolved + '/index.mjs';
    return null;
  }

  function rewriteRelativeEsmToBareSpecifiers(sourceText, filePath, jsPathSet) {
    var baseDir = dirnameOf(filePath);
    function replaceSpecifier(match, prefix, spec, suffix) {
      var targetPath = resolveJsVfsTarget(spec, baseDir, jsPathSet);
      if (!targetPath) return match;
      return prefix + VFS_BARE_PREFIX + targetPath + suffix;
    }
    return sourceText
      .replace(/(\b(?:import|export)\s+[^'";]*?\bfrom\s*['"])([^'"]+)(['"])/g, replaceSpecifier)
      .replace(/(\bimport\s*['"])([^'"]+)(['"])/g, replaceSpecifier)
      .replace(/(\bimport\s*\(\s*['"])([^'"]+)(['"]\s*\))/g, replaceSpecifier);
  }

  function mountArtifact(payload) {
    revokeAllBlobs();

    currentEntryPath = normalizeVfsPath(payload.entryPath || 'index.html', '') || 'index.html';
    currentOfflineOnly = Boolean(payload.offlineOnly);
    var allowedHosts =
      Array.isArray(payload.allowedCdnHosts) && payload.allowedCdnHosts.length > 0
        ? payload.allowedCdnHosts
        : DEFAULT_ALLOWED_CDN_HOSTS;
    currentAllowedCdnSet = new Set(
      allowedHosts.map(function (h) {
        return String(h).toLowerCase();
      }),
    );

    // 1. Insert dynamic CSP <meta> as FIRST child of <head> BEFORE creating scripts or DOM content
    insertHeadCspMeta(currentOfflineOnly, allowedHosts);

    // 2. Populate raw VFS entries & create single-pass Blob URLs for non-JS assets
    var rawFiles = Array.isArray(payload.files) ? payload.files : [];
    var rawEntries = [];
    var pathToBlobUrl = new Map();
    var jsPathSet = new Set();

    for (var i = 0; i < rawFiles.length; i += 1) {
      var item = rawFiles[i];
      if (!item || typeof item.path !== 'string') continue;
      var normPath = normalizeVfsPath(item.path, '');
      if (!normPath) continue;
      var bytes =
        item.bytes instanceof Uint8Array
          ? item.bytes
          : item.bytes instanceof ArrayBuffer
            ? new Uint8Array(item.bytes)
            : typeof item.text === 'string'
              ? new TextEncoder().encode(item.text)
              : new Uint8Array(0);
      var mimeType = typeof item.mimeType === 'string' && item.mimeType ? item.mimeType : 'application/octet-stream';
      rawEntries.push({ path: normPath, mimeType: mimeType, bytes: bytes });
      if (isJavaScriptAsset(normPath, mimeType)) {
        jsPathSet.add(normPath);
      } else {
        var nonJsBlobUrl = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
        activeBlobUrls.push(nonJsBlobUrl);
        pathToBlobUrl.set(normPath, nonJsBlobUrl);
        vfsMap.set(normPath, { path: normPath, mimeType: mimeType, bytes: bytes, blobUrl: nonJsBlobUrl });
      }
    }

    // Rewrite relative ESM specifiers to deterministic `__verdor_vfs__/<resolvedPath>` bare specifiers
    // in memory, then create EACH JS Blob URL ONCE (supports arbitrary multi-hop & circular ESM graphs).
    var decoder = new TextDecoder('utf-8');
    for (var k = 0; k < rawEntries.length; k += 1) {
      var modItem = rawEntries[k];
      if (!jsPathSet.has(modItem.path)) continue;
      var text = decoder.decode(modItem.bytes);
      var rewritten = rewriteRelativeEsmToBareSpecifiers(text, modItem.path, jsPathSet);
      var finalUrl = URL.createObjectURL(new Blob([rewritten], { type: 'text/javascript; charset=utf-8' }));
      activeBlobUrls.push(finalUrl);
      pathToBlobUrl.set(modItem.path, finalUrl);
      vfsMap.set(modItem.path, {
        path: modItem.path,
        mimeType: 'text/javascript; charset=utf-8',
        bytes: modItem.bytes,
        blobUrl: finalUrl,
      });
    }

    // 3. Install & lock fetch / XMLHttpRequest.prototype.open / navigator.sendBeacon shims
    installLockedNetworkShims();

    // 4. Parse entry HTML
    var entryFile = vfsMap.get(currentEntryPath);
    if (!entryFile) {
      postToHost({ type: 'verdor-artifact:error', message: 'Entry file not found: ' + currentEntryPath });
      return;
    }

    var htmlText = decoder.decode(entryFile.bytes);
    var parsedDoc = new DOMParser().parseFromString(htmlText, 'text/html');
    var entryDir = dirnameOf(currentEntryPath);

    // Strip any meta CSP / base tags inside untrusted artifact HTML so host policy stays authoritative
    var forbiddenTags = parsedDoc.querySelectorAll('meta[http-equiv="Content-Security-Policy" i], base');
    for (var f = 0; f < forbiddenTags.length; f += 1) {
      var node = forbiddenTags[f];
      if (node.parentNode) node.parentNode.removeChild(node);
    }

    // Rewrite relative src/href attributes in parsed document to VFS blob URLs
    var attrTargets = parsedDoc.querySelectorAll('[src], [href]');
    for (var a = 0; a < attrTargets.length; a += 1) {
      var el = attrTargets[a];
      ['src', 'href'].forEach(function (attr) {
        var val = el.getAttribute(attr);
        if (!val || !isRelativeAssetRef(val)) return;
        var resolved = normalizeVfsPath(val, entryDir);
        var mapped = pathToBlobUrl.get(resolved);
        if (mapped) {
          el.setAttribute(attr, mapped);
        }
      });
    }

    // Build importmap registering deterministic `__verdor_vfs__/<vfsPath>` plus top-level `./` & `/` mappings
    var importsMap = {};
    pathToBlobUrl.forEach(function (blobUrl, vfsPath) {
      if (jsPathSet.has(vfsPath)) {
        importsMap[VFS_BARE_PREFIX + vfsPath] = blobUrl;
        importsMap['./' + vfsPath] = blobUrl;
        importsMap['/' + vfsPath] = blobUrl;
        importsMap[vfsPath] = blobUrl;
      }
    });

    var head = document.head;
    var existingChildren = Array.prototype.slice.call(head.children);
    for (var c = 0; c < existingChildren.length; c += 1) {
      var child = existingChildren[c];
      if (child.tagName === 'META' && child.getAttribute('http-equiv') === 'Content-Security-Policy') {
        continue;
      }
      if (child.tagName === 'META' && child.hasAttribute('charset')) {
        continue;
      }
      head.removeChild(child);
    }

    if (Object.keys(importsMap).length > 0) {
      var importMapScript = document.createElement('script');
      importMapScript.type = 'importmap';
      importMapScript.textContent = JSON.stringify({ imports: importsMap });
      head.appendChild(importMapScript);
    }

    var scriptsToRun = [];
    function cloneAndCollectScripts(sourceContainer, targetContainer) {
      var nodes = Array.prototype.slice.call(sourceContainer.childNodes);
      for (var idx = 0; idx < nodes.length; idx += 1) {
        var n = nodes[idx];
        if (n.nodeType === 1 && n.tagName === 'SCRIPT') {
          scriptsToRun.push({ node: n, target: targetContainer });
        } else {
          targetContainer.appendChild(document.importNode(n, true));
        }
      }
    }

    if (parsedDoc.head) {
      cloneAndCollectScripts(parsedDoc.head, head);
    }

    document.body.innerHTML = '';
    if (parsedDoc.body) {
      cloneAndCollectScripts(parsedDoc.body, document.body);
    }

    for (var s = 0; s < scriptsToRun.length; s += 1) {
      var itemScript = scriptsToRun[s];
      var srcNode = itemScript.node;
      var newScript = document.createElement('script');
      for (var at = 0; at < srcNode.attributes.length; at += 1) {
        var attrObj = srcNode.attributes[at];
        newScript.setAttribute(attrObj.name, attrObj.value);
      }
      if (!srcNode.getAttribute('src') && srcNode.textContent) {
        var scriptType = (srcNode.getAttribute('type') || '').toLowerCase();
        newScript.textContent =
          scriptType === 'module'
            ? rewriteRelativeEsmToBareSpecifiers(srcNode.textContent, currentEntryPath, jsPathSet)
            : srcNode.textContent;
      }
      itemScript.target.appendChild(newScript);
    }

    postToHost({ type: 'verdor-artifact:ready', entryPath: currentEntryPath });
  }

  installLockedNetworkShims();

  window.addEventListener('message', function onInitMessage(event) {
    if (event.source !== window.parent) return;
    if (activePort) return;
    var data = event.data;
    if (!data || data.type !== 'verdor-artifact:init') return;
    if (!expectedNonce || typeof data.nonce !== 'string' || data.nonce !== expectedNonce) {
      return;
    }
    var port = event.ports && event.ports[0];
    if (!port) return;

    activePort = port;
    window.removeEventListener('message', onInitMessage);

    activePort.onmessage = function onPortMessage(portEvent) {
      var msg = portEvent.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'verdor-artifact:mount') {
        try {
          mountArtifact(msg);
        } catch (err) {
          postToHost({
            type: 'verdor-artifact:error',
            message: err instanceof Error ? err.message : String(err),
          });
        }
      } else if (msg.type === 'verdor-artifact:dispose') {
        revokeAllBlobs();
      }
    };
    activePort.start();
    postToHost({ type: 'verdor-artifact:handshake-ok' });
  });

  window.addEventListener('unload', function () {
    revokeAllBlobs();
  });
})();
