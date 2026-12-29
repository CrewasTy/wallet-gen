// Yalnızca bildirim gösterir. Sayfayı saklamaz, ağa çıkmaz; kimden ne geldiğini bilmez.
addEventListener("install", () => skipWaiting());
addEventListener("push", (e) =>
  e.waitUntil(Promise.all([
    registration.showNotification("Perde", { body: "Seni bekleyen bir şey var.", tag: "perde", icon: "/icon-192.png", badge: "/badge.png", lang: "tr" }),
    navigator.setAppBadge?.(),
  ])),
);
addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(([open]) => (open ? open.focus() : clients.openWindow("/"))));
});
