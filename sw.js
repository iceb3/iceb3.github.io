// Gridea Pro PWA Service Worker
var VERSION = '1796282890';
var STATIC_CACHE = 'gridea-static-' + VERSION;
var PAGE_CACHE = 'gridea-pages';
var OFFLINE_URL = '/offline.html';
var NETWORK_TIMEOUT = 2500;
var PAGE_CACHE_LIMIT = 100;

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(STATIC_CACHE).then(function (cache) {
      return cache.add(OFFLINE_URL);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

// 激活：只清理 Gridea 自己的旧缓存——页面缓存保留，静态缓存保留当前和上一版本
// （旧版 sw.js 的缓存名是 gridea-v<时间>，同样按静态缓存处理）
self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (names) {
      var statics = names.filter(function (name) {
        return /^gridea-(static-|v)\d+$/.test(name);
      }).sort(function (a, b) {
        return versionOf(b) - versionOf(a);
      });
      var keep = [PAGE_CACHE, STATIC_CACHE];
      for (var i = 0; i < statics.length; i++) {
        if (statics[i] !== STATIC_CACHE) { keep.push(statics[i]); break; }
      }
      return Promise.all(names.filter(function (name) {
        return name.indexOf('gridea-') === 0 && keep.indexOf(name) === -1;
      }).map(function (name) {
        return caches.delete(name);
      }));
    }).then(function () {
      // 导航预加载：Service Worker 启动的同时就发出页面请求，省掉启动耗时
      if (self.registration.navigationPreload) {
        return self.registration.navigationPreload.enable();
      }
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var request = event.request;

  if (request.method !== 'GET') return;
  if (!request.url.startsWith(self.location.origin)) return;

  if (request.mode === 'navigate') {
    event.respondWith(handlePage(event));
    return;
  }
  if (isStaticAsset(request.url)) {
    event.respondWith(handleStatic(event));
  }
});

function handlePage(event) {
  var request = event.request;
  var network = Promise.resolve(event.preloadResponse).then(function (preloaded) {
    return preloaded || fetch(request);
  }).then(function (response) {
    if (response.ok) {
      var copy = response.clone();
      caches.open(PAGE_CACHE).then(function (cache) {
        return cache.put(request, copy).then(function () {
          return trimCache(cache, PAGE_CACHE_LIMIT);
        });
      });
    }
    return response;
  });
  event.waitUntil(network.catch(function () {}));

  function cached() {
    return caches.match(request);
  }
  return raceNetwork(network, cached, function () {
    return cached().then(function (hit) {
      return hit || caches.match(OFFLINE_URL);
    });
  });
}

function handleStatic(event) {
  var request = event.request;
  return caches.open(STATIC_CACHE).then(function (cache) {
    return cache.match(request).then(function (hit) {
      if (hit) return hit;
      var network = fetch(request).then(function (response) {
        if (response.ok) {
          cache.put(request, response.clone());
        }
        return response;
      });
      event.waitUntil(network.catch(function () {}));
      // caches.match 会查所有缓存，即上一版本缓存里的同名文件
      function older() {
        return caches.match(request);
      }
      return raceNetwork(network, older, older);
    });
  });
}

// 网络在 NETWORK_TIMEOUT 内返回就用网络结果；超时后 fallback() 有结果就先用它，没有就继续等网络；
// 网络失败时用 onError() 的结果，它也没有就把网络错误抛给浏览器
function raceNetwork(network, fallback, onError) {
  return new Promise(function (resolve, reject) {
    var settled = false;
    function finish(response) {
      if (settled || !response) return;
      settled = true;
      clearTimeout(timer);
      resolve(response);
    }
    var timer = setTimeout(function () {
      fallback().then(finish, function () {});
    }, NETWORK_TIMEOUT);
    network.then(finish, function (err) {
      clearTimeout(timer);
      if (settled) return;
      onError().then(function (response) {
        if (response) finish(response);
        else { settled = true; reject(err); }
      }, function () {
        settled = true;
        reject(err);
      });
    });
  });
}

function trimCache(cache, limit) {
  return cache.keys().then(function (keys) {
    if (keys.length <= limit) return;
    return Promise.all(keys.slice(0, keys.length - limit).map(function (key) {
      return cache.delete(key);
    }));
  });
}

function versionOf(name) {
  return parseInt(name.replace(/^\D+/, ''), 10) || 0;
}

function isStaticAsset(url) {
  return /\.(css|js|png|jpg|jpeg|gif|svg|webp|ico|woff|woff2|ttf|eot|json)(\?.*)?$/i.test(url);
}
