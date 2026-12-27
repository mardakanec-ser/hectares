/* Рисование контура поля на карте. Состояние st = {pts: [[lat, lon]], closed, hist} живёт у вызывающего. */
(function (root) {
  'use strict';
  const side = (a, b, c) => Math.sign((b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]));
  const cuts = (a, b, c, d) => side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
  /* Пересекает ли контур сам себя */
  function crossed(p) {
    const n = p.length;
    for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) if (!(i === 0 && j === n - 1) && cuts(p[i], p[i + 1], p[j], p[(j + 1) % n])) return true;
    return false;
  }

  function editor(map, st, onChange) {
    const L = root.L, group = L.layerGroup().addTo(map), bad = '#cf3b2c', good = '#8dc63f';
    const px = p => map.latLngToContainerPoint(p), copy = () => st.pts.map(p => p.slice());
    const icon = c => L.divIcon({ className: 'vx ' + c, iconSize: [26, 26], iconAnchor: [13, 13] });
    let shape = null, rubber = null;
    const remember = () => { st.hist.push([copy(), st.closed]); if (st.hist.length > 200) st.hist.shift(); };
    const changed = () => { draw(); onChange(); };
    const paint = () => { const c = crossed(st.pts) && st.closed ? bad : good; shape.setLatLngs(st.pts); shape.setStyle({ color: c, fillColor: c }); };

    function handle(i, at, mid) {
      const m = L.marker(at, { icon: icon(mid ? 'mid' : i === 0 && !st.closed ? 'first' : ''), draggable: true, keyboard: false, zIndexOffset: mid ? 0 : 500 });
      m.on('dragstart', () => { remember(); if (mid) st.pts.splice(i, 0, at.slice()); });
      m.on('drag', () => { const q = m.getLatLng(); st.pts[i] = [q.lat, q.lng]; paint(); onChange(); });
      m.on('dragend', changed);
      m.on('click', () => { if (!mid && i === 0 && !st.closed) close(); });
      if (!mid) m.on('contextmenu', () => { if (st.pts.length > (st.closed ? 3 : 0)) { remember(); st.pts.splice(i, 1); changed(); } });
      group.addLayer(m);
    }
    function draw() {
      group.clearLayers(); rubber = null;
      const s = { color: good, weight: 3, fillColor: good, fillOpacity: st.closed ? .2 : .08, interactive: false };
      shape = (st.closed ? L.polygon(st.pts, s) : L.polyline(st.pts, s)).addTo(group);
      if (st.pts.length) paint();
      if (st.closed) st.pts.forEach((a, i) => {
        const b = st.pts[(i + 1) % st.pts.length];
        if (px(a).distanceTo(px(b)) > 48) handle(i + 1, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], true);
      });
      st.pts.forEach((p, i) => handle(i, p));
      map.getContainer().classList.toggle('drawing', !st.closed);
    }
    function close() { if (st.closed || st.pts.length < 3) return; remember(); st.closed = true; changed(); }
    function add(e) {
      if (st.closed) return;
      const last = st.pts[st.pts.length - 1];
      if (last && px(last).distanceTo(e.containerPoint) < 6) return;          // второй щелчок двойного нажатия
      if (st.pts.length > 2 && px(st.pts[0]).distanceTo(e.containerPoint) < 12) return close();
      remember(); st.pts.push([e.latlng.lat, e.latlng.lng]); changed();
    }
    function move(e) {
      if (st.closed || !st.pts.length) return;
      const p = [st.pts[st.pts.length - 1], e.latlng];
      if (rubber) rubber.setLatLngs(p); else rubber = L.polyline(p, { color: good, weight: 2, dashArray: '5 6', interactive: false }).addTo(group);
    }
    const on = { click: add, mousemove: move, dblclick: close, zoomend: draw }, dbl = map.doubleClickZoom.enabled();
    map.doubleClickZoom.disable(); map.on(on); draw();
    return {
      undo() { const h = st.hist.pop(); if (h) { [st.pts, st.closed] = h; changed(); } },
      close,
      stop() { map.off(on); map.removeLayer(group); map.getContainer().classList.remove('drawing'); if (dbl) map.doubleClickZoom.enable(); }
    };
  }
  root.HA = Object.assign(root.HA || {}, { crossed, editor });
})(typeof globalThis !== 'undefined' ? globalThis : window);
