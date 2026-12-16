/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-afac4cd2'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "fceb6b0ba25fa7ef54fbd1513f9c32ab"
  }, {
    "url": "pwa-512x512.png",
    "revision": "6c91f6cb17c4b5a2ae59716d0fc1914d"
  }, {
    "url": "pwa-192x192.png",
    "revision": "841e56392b62de1da9e81a72035c017a"
  }, {
    "url": "logo-mathaq.png",
    "revision": "6c91f6cb17c4b5a2ae59716d0fc1914d"
  }, {
    "url": "index.html",
    "revision": "85bc9a96765318665c6d650861158fe3"
  }, {
    "url": "icon.svg",
    "revision": "45e2719f7a3ff0c403dbb9b7fde338dc"
  }, {
    "url": "icon-maskable.svg",
    "revision": "3020a739162c64b4afac37dcb9c11b7b"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "5e057e1881a5165b0a72760930c8ade5"
  }, {
    "url": "src/assets/images/mathaq_official_logo_1796565047577.jpg",
    "revision": "0f4ee33c3d5e0004119c06008e593479"
  }, {
    "url": "src/assets/images/login_yemeni_chef_kitchen_1796580014639.jpg",
    "revision": "82ca8659958f972a145c88b5436d0f9c"
  }, {
    "url": "src/assets/images/almathaq_identity_bg_1795881353881.jpg",
    "revision": "b3c5798ab829a9ef3760a153f2ed2998"
  }, {
    "url": "assets/workbox-window.prod.es5-Bd17z0YL.js",
    "revision": null
  }, {
    "url": "assets/web-BQPgFMG_.js",
    "revision": null
  }, {
    "url": "assets/web-AuDDHVq_.js",
    "revision": null
  }, {
    "url": "assets/login_yemeni_chef_kitchen_1796580014639-DThbvzy7.jpg",
    "revision": null
  }, {
    "url": "assets/index-N41wi2Re.js",
    "revision": null
  }, {
    "url": "assets/index-Dp6_dKTZ.css",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "5e057e1881a5165b0a72760930c8ade5"
  }, {
    "url": "icon.svg",
    "revision": "45e2719f7a3ff0c403dbb9b7fde338dc"
  }, {
    "url": "logo-mathaq.png",
    "revision": "6c91f6cb17c4b5a2ae59716d0fc1914d"
  }, {
    "url": "pwa-192x192.png",
    "revision": "841e56392b62de1da9e81a72035c017a"
  }, {
    "url": "pwa-512x512.png",
    "revision": "6c91f6cb17c4b5a2ae59716d0fc1914d"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "fceb6b0ba25fa7ef54fbd1513f9c32ab"
  }, {
    "url": "manifest.webmanifest",
    "revision": "85e7e8baec4645922a8c5c168b889c99"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//]
  }));
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "gstatic-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
