const drawingCanvas = document.getElementById('drawingCanvas');
const previewCanvas = document.getElementById('previewCanvas');
const previewTitle = document.getElementById('previewTitle');
let previewCtx = previewCanvas.getContext('2d');

const brushSizeInput = document.getElementById('brushSize');
const brushValue = document.getElementById('brushValue');
const bgColorBtn = document.getElementById('bg-color-btn');
const showGuidesInput = document.getElementById('showGuides');
const selectedLayerOpacityInput = document.getElementById('selectedLayerOpacity');
const otherLayerOpacityInput = document.getElementById('otherLayerOpacity');
const autoDeleteDetachedInput = document.getElementById('autoDeleteDetached');
const blockTouchDrawingInput = document.getElementById('blockTouchDrawing');
const fullscreenToggle = document.getElementById('fullscreenToggle');

const undoStack = [];
const redoStack = [];
const MAX_HISTORY = 50;
const FULLSCREEN_HISTORY_KEY = '__transparentDrawerFullscreenToken';
const MIN_SEGMENTS = 8;
const MAX_SEGMENTS = 24;
const SEGMENT_STEP = 2;

// View transform (Zoom / Pan)
const docHeight = 2048;
const docWidth = 2048;
let scale = 1;
const MIN_SCALE = 1;
const MAX_SCALE = 10;
let offsetX = 0; // translation in CSS pixels
let offsetY = 0;

// Pan state
let isPanning = false;
let panStartX = 0;
let panStartY = 0;
let panOriginOffsetX = 0;
let panOriginOffsetY = 0;

let isDrawing = false;
let activeDrawingPointerId = null;
let activePanPointerId = null;
let lastX = 0;
let lastY = 0;
let currentTool = 'eraser';
let startX = 0;
let startY = 0;
let previewImageData = null;
let autoDeleteDetached = false;
let blockTouchDrawing = true;
let fullscreenHistoryToken = null;
let fullscreenHistoryEntryActive = false;
let ignoreFullscreenPopstate = false;
let currentSegments = 12;

let showGuides = true;

// Touch / Pinch state
let isPinching = false;
let pinchData = null; // { startDist, initialScale, panOriginOffsetX, panOriginOffsetY, startCenterClientX, startCenterClientY }
const touchPointers = new Map();

// Layers management
let layers = [];
let currentLayerIndex = 0;
let layerDragState = null;

// Segment positioning / size factor (Segment slightly smaller and centered)
let segOffX = 0;
let segOffY = 0;
const SEGMENT_RADIUS_FACTOR = 1.75;

// Popup / settings: reusable element
let __layerSettingsPopup = null;
let __layerSettingsOutsideListener = null;
let __exportPopup = null;
let __exportOutsideListener = null;
let __importPopup = null;
let __importOutsideListener = null;
let __projectsPopup = null;
let __projectsOutsideListener = null;

// Color picker
let __colorPopup = null;
let __colorOutsideListener = null;
let __colorPicker = null;
let cpLayerIndex = 0;
let canvasBgColor = '#ffffff';

// Colors for automatic layer color sequence (start at yellow)
const LAYER_HUE_START = 60; // yellow
const LAYER_HUE_STEP = 15;

let selectedLayerOpacity = 0.5;
let otherLayerOpacity = 0.5;

// Save / load
let projectTitle = '';
let loadedProjectTitle = '';
let usingUsedTitle = false;
let hasUnsavedProgress = false;
let lastSavedState = null;
let __newProjectPopup = null;
let __newProjectOutsideListener = null;
const IDB_DB_NAME = 'transparent_project_db';
const IDB_STORE = 'kv';

function updatePreviewTitle(name = projectTitle) {
    const displayName = typeof name === 'string' && name.trim() ? name : 'Untitled';
    const displayedTitle = `${displayName}${hasUnsavedProgress ? ' *' : ''}`;
    previewTitle.textContent = displayedTitle;
    previewTitle.title = displayedTitle;
}

function setUnsavedProgress(isUnsaved) {
    hasUnsavedProgress = isUnsaved;
    updatePreviewTitle();
}

class Layer {
    constructor(name) {
        this.name = name;
        this.opacity = 0.5;
        this.visible = true;
        this.color = '#2d7a8f';
        this.canvas = document.createElement('canvas');
        this.canvas.width = drawingCanvas.width;
        this.canvas.height = drawingCanvas.height;
        this.ctx = this.canvas.getContext('2d');
    }
}

// --- Transform helpers ---
drawingCanvas.style.transformOrigin = '0 0';

function adjustCanvasViewportSize() {
    const viewport = document.getElementById('canvasViewport');
    if (!viewport) return;

    viewport.style.width = '100%';
    viewport.style.height = '100%';
}

function resizeDrawingCanvas() {
    const viewport = document.getElementById('canvasViewport');
    if (!viewport) return;

    const displaySize = Math.max(1, Math.floor(Math.min(viewport.clientWidth, viewport.clientHeight)));

    drawingCanvas.style.width = displaySize + 'px';
    drawingCanvas.style.height = displaySize + 'px';

    drawingCanvas.style.transformOrigin = '0 0';
    updateTransformStyle();
    ensurePreviewBuffer();
    updateCanvasAndPreview();
}

function updateTransformStyle() {
    const viewport = document.getElementById('canvasViewport');
    const centeredX = (viewport.clientWidth - drawingCanvas.offsetWidth * scale) / 2;
    const centeredY = (viewport.clientHeight - drawingCanvas.offsetHeight * scale) / 2;
    drawingCanvas.style.transform = `translate(${centeredX + offsetX}px, ${centeredY + offsetY}px) scale(${scale})`;
    if (isPanning) {
        drawingCanvas.style.cursor = 'grabbing';
    } else {
        drawingCanvas.style.cursor = 'crosshair';
    }
}

function screenToCanvasCoords(clientX, clientY) {
    const rect = drawingCanvas.getBoundingClientRect();

    // CSS px -> canvas internal px
    const scaleX = drawingCanvas.width / rect.width;
    const scaleY = drawingCanvas.height / rect.height;

    const cssX = clientX - rect.left;
    const cssY = clientY - rect.top;

    const x = cssX * scaleX;
    const y = cssY * scaleY;

    return { x, y };
}

// Ensure preview canvas internal buffer matches displayed size (HiDPI aware)
function ensurePreviewBuffer() {
    if (!previewCanvas) return;
    const rect = previewCanvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const displayW = Math.max(1, Math.round(rect.width || previewCanvas.style.width.replace('px', '') || previewCanvas.width));
    const displayH = Math.max(1, Math.round(rect.height || previewCanvas.style.height.replace('px', '') || previewCanvas.height));
    const pixelW = displayW * dpr;
    const pixelH = displayH * dpr;

    if (previewCanvas.width !== pixelW || previewCanvas.height !== pixelH) {
        //previewCanvas.width = pixelW;
        //previewCanvas.height = pixelH;
        previewCanvas.style.width = displayW + 'px';
        previewCanvas.style.height = displayH + 'px';
        previewCtx = previewCanvas.getContext('2d');
        previewCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
}

// UpdatePreview: computes segment metrics in preview display pixels and centers main canvas
function updatePreview() {
    if (!previewCanvas) return;
    //ensurePreviewBuffer();
    if (!previewCtx) return;

    const dpr = window.devicePixelRatio || 1;
    const displayW = previewCanvas.width / dpr;
    const displayH = previewCanvas.height / dpr;

    const info = getSegmentInfo();
    if (!info) return;

    const fullDestW = displayW;
    const fullDestH = displayH;
    const baseScale = fullDestW / drawingCanvas.width;

    let dispRadius = info.radius * baseScale;

    const maxAllowedRadius = Math.min(displayW, displayH) / 2 * 0.98;

    const fitScale = dispRadius > 0 ? Math.min(1, maxAllowedRadius / dispRadius) : 1;

    const destW = fullDestW * fitScale;
    const destH = fullDestH * fitScale;
    const scale = destW / drawingCanvas.width;

    const centerX = displayW / 2;
    const centerY = displayH / 2;
    const dx = centerX - info.cx * scale;
    const dy = centerY - info.cy * scale;

    const dispRadiusFinal = info.radius * scale;
    const anglePerSegment = info.anglePerSegment;
    const startAngle = info.startAngle;

    previewCtx.save();
    previewCtx.clearRect(0, 0, displayW, displayH);
    previewCtx.fillStyle = canvasBgColor;
    previewCtx.fillRect(0, 0, displayW, displayH);

    for (let i = 0; i < info.segments; i++) {
        previewCtx.save();

        previewCtx.translate(centerX, centerY);
        previewCtx.rotate(anglePerSegment * i);

        if (i % 2 === 1) {
            previewCtx.rotate(anglePerSegment / 2);
            previewCtx.scale(-1, 1);
            previewCtx.rotate(-anglePerSegment / 2);
        }

        previewCtx.translate(-centerX, -centerY);

        previewCtx.beginPath();
        previewCtx.moveTo(centerX, centerY);
        previewCtx.lineTo(
            centerX + dispRadiusFinal * Math.cos(startAngle),
            centerY + dispRadiusFinal * Math.sin(startAngle)
        );
        previewCtx.arc(centerX, centerY, dispRadiusFinal, startAngle, startAngle + anglePerSegment);
        previewCtx.closePath();
        previewCtx.clip();

        previewCtx.drawImage(
            drawingCanvas,
            0, 0, drawingCanvas.width, drawingCanvas.height,
            dx, dy, destW, destH
        );

        previewCtx.restore();
    }

    previewCtx.restore();
}

// Draw composed drawing canvas from layer canvases
function getAdjustedLayerOpacity(layerOpacity, controlValue) {
    const value = Math.max(0, Math.min(1, controlValue));
    if (value <= 0.5) return layerOpacity * value * 2;
    return layerOpacity + (1 - layerOpacity) * (value - 0.5) * 2;
}

function renderDrawingCanvas(selectedOpacityValue = selectedLayerOpacity, otherOpacityValue = otherLayerOpacity) {
    const ctx = drawingCanvas.getContext('2d');
    ctx.clearRect(0, 0, drawingCanvas.width, drawingCanvas.height);
    ctx.fillStyle = typeof canvasBgColor !== 'undefined' ? canvasBgColor : '#ffffff';
    ctx.fillRect(0, 0, drawingCanvas.width, drawingCanvas.height);

    for (let i = 0; i < layers.length; i++) {
        const layer = layers[i];

        if (!layer.visible) continue;

        const opacityControl = i === currentLayerIndex ? selectedOpacityValue : otherOpacityValue;
        ctx.globalAlpha = getAdjustedLayerOpacity(layer.opacity, opacityControl);
        ctx.drawImage(layer.canvas, 0, 0);
    }
    ctx.globalAlpha = 1;

    drawSegmentGuideOverlay();
}

function updateCanvasAndPreview() {
    renderDrawingCanvas(0.5, 0.5);
    updatePreview();
    if (selectedLayerOpacity !== 0.5 || otherLayerOpacity !== 0.5) renderDrawingCanvas();
}

// Draw the segment guide overlay
function drawSegmentGuideOverlay() {
    const info = getSegmentInfo();

    const ctx = drawingCanvas.getContext('2d');
    ctx.save();
    ctx.strokeStyle = 'rgba(0,0,0,1)';
    ctx.lineWidth = 5;

    if (showGuides) {
        ctx.beginPath();
        ctx.moveTo(info.cx, info.cy);
        ctx.lineTo(
            info.cx + info.radius * Math.cos(info.startAngle),
            info.cy + info.radius * Math.sin(info.startAngle)
        );
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(info.cx, info.cy);
        ctx.lineTo(
            info.cx + info.radius * Math.cos(info.startAngle + info.anglePerSegment),
            info.cy + info.radius * Math.sin(info.startAngle + info.anglePerSegment)
        );
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(info.cx, info.cy, info.radius, info.startAngle, info.startAngle + info.anglePerSegment);
        ctx.stroke();
    }

    ctx.restore();
}

// Layers functions
function addLayer(name = null, opacity = 0.5, visible = true, color = null, canvas = null, dontSaveState = false) {
    if (!dontSaveState) {
        saveState();
    }

    if (!name) name = `Layer ${layers.length + 1}`;
    const layer = new Layer(name);
    layer.opacity = opacity;
    layer.visible = visible;

    if (!color) {
        if (layers.length === 0) {
            const hslColor = `hsl(${LAYER_HUE_START}, 100%, 50%)`;
            layer.color = hslToHex(hslColor);
        } else {
            const lastColor = layers[layers.length - 1].color;
            const hsl = hexToHsl(lastColor);
            const newHue = (hsl.h - LAYER_HUE_STEP + 360) % 360;
            const newColor = `hsl(${newHue}, ${hsl.s}%, ${hsl.l}%)`;
            layer.color = hslToHex(newColor);
        }
    } else {
        layer.color = color;
    }

    if (!canvas) {
        layer.ctx.save();
        applySegmentClip(layer.ctx);
        layer.ctx.fillStyle = layer.color;
        layer.ctx.fillRect(0, 0, layer.canvas.width, layer.canvas.height);
        layer.ctx.restore();
    } else {
        layer.canvas = canvas;
        layer.ctx = canvas.getContext('2d');
    }

    layers.push(layer);
    currentLayerIndex = layers.length - 1;
    updateLayersPanel();
    updateCanvasAndPreview();
}

function deleteLayer() {
    if (layers.length <= 1) {
        alert('You must have at least one layer!');
        return;
    }

    saveState();

    layers.splice(currentLayerIndex, 1);
    if (currentLayerIndex >= layers.length) currentLayerIndex = layers.length - 1;
    updateLayersPanel();
    updateCanvasAndPreview();
}

function copyLayer() {
    if (!layers || layers.length === 0) return;

    saveState();

    const src = layers[currentLayerIndex];

    const baseName = src.name.replace(/\s*\(\d+\)\s*$/, '').trim();

    function escapeRegex(s) {
        return s.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&');
    }

    const baseEsc = escapeRegex(baseName);
    const re = new RegExp('^' + baseEsc + '\\s*\\((\\d+)\\)$');
    let maxIndex = 0;
    for (let i = 0; i < layers.length; i++) {
        const m = layers[i].name.match(re);
        if (m) {
            const n = parseInt(m[1], 10);
            if (!isNaN(n) && n > maxIndex) maxIndex = n;
        }
    }

    const nextIndex = maxIndex + 1;
    const copyName = `${baseName} (${nextIndex})`;

    const newLayer = new Layer(copyName);
    newLayer.opacity = src.opacity;
    newLayer.visible = src.visible;

    const lastColor = layers[currentLayerIndex].color;
    const hsl = hexToHsl(lastColor);
    const newHue = (hsl.h - LAYER_HUE_STEP + 360) % 360;
    const newColor = `hsl(${newHue}, ${hsl.s}%, ${hsl.l}%)`;
    newLayer.color = hslToHex(newColor);

    newLayer.ctx.clearRect(0, 0, newLayer.canvas.width, newLayer.canvas.height);
    newLayer.ctx.drawImage(
        src.canvas,
        0, 0, src.canvas.width, src.canvas.height,
        0, 0, newLayer.canvas.width, newLayer.canvas.height
    );

    try {
        const w = newLayer.canvas.width;
        const h = newLayer.canvas.height;
        const imageData = newLayer.ctx.getImageData(0, 0, w, h);
        const data = imageData.data;
        const rNew = parseInt(newLayer.color.slice(1, 3), 16);
        const gNew = parseInt(newLayer.color.slice(3, 5), 16);
        const bNew = parseInt(newLayer.color.slice(5, 7), 16);

        for (let i = 0; i < data.length; i += 4) {
            const a = data[i + 3];
            if (a !== 0) {
                data[i] = rNew;
                data[i + 1] = gNew;
                data[i + 2] = bNew;
            }
        }
        newLayer.ctx.putImageData(imageData, 0, 0);
    } catch (err) {
        console.warn('Recolor failed for copied layer:', err);
    }

    const insertIndex = currentLayerIndex + 1;
    layers.splice(insertIndex, 0, newLayer);
    currentLayerIndex = insertIndex;

    updateLayersPanel();
    updateCanvasAndPreview();
}

function updateLayersPanel() {
    const panel = document.getElementById('layersPanel');
    panel.innerHTML = '';

    for (let i = layers.length - 1; i >= 0; i--) {
        const layer = layers[i];

        const layerItem = document.createElement('div');
        layerItem.className = `layer-item ${i === currentLayerIndex ? 'active' : ''}`;
        layerItem.dataset.index = i;
        layerItem.addEventListener('click', (e) => {
            if (e.target.tagName === 'INPUT') return;
            selectLayer(i);
        });

        const visWrapper = document.createElement('div');
        visWrapper.className = 'layer-vis-wrapper';
        const visibilityCheckbox = document.createElement('input');
        visibilityCheckbox.type = 'checkbox';
        visibilityCheckbox.className = 'layer-visibility';
        visibilityCheckbox.checked = layer.visible;
        visibilityCheckbox.title = 'Toggle layer visibility';
        visibilityCheckbox.addEventListener('change', (e) => {
            e.stopPropagation();
            toggleLayerVisibility(i, visibilityCheckbox.checked);
        });
        visibilityCheckbox.addEventListener('click', e => e.stopPropagation());
        visibilityCheckbox.addEventListener('mousedown', e => e.stopPropagation());
        visWrapper.appendChild(visibilityCheckbox);
        layerItem.appendChild(visWrapper);

        const colorBtn = document.createElement('button');
        colorBtn.type = 'button';
        colorBtn.className = 'color-popup-btn';
        colorBtn.style.backgroundColor = layer.color;
        colorBtn.title = 'Layer color';
        colorBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            cpLayerIndex = i;
            openColorPopup(layer.color);
        });
        layerItem.appendChild(colorBtn);

        const title = document.createElement('div');
        title.className = 'layer-title';
        title.textContent = layer.name;
        title.style.flex = '1';
        title.style.cursor = 'pointer';
        layerItem.appendChild(title);

        const gearBtn = document.createElement('button');
        gearBtn.type = 'button';
        gearBtn.className = 'layer-gear';
        gearBtn.innerHTML = '⚙';
        gearBtn.style.width = '32px';
        gearBtn.style.height = '32px';
        gearBtn.style.fontSize = '24px';
        gearBtn.style.padding = '0';
        gearBtn.title = 'Settings';
        gearBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            openLayerSettings(i, gearBtn);
        });
        layerItem.appendChild(gearBtn);

        const dragHandle = document.createElement('button');
        dragHandle.type = 'button';
        dragHandle.className = 'layer-drag-handle';
        dragHandle.textContent = '⋮⋮';
        dragHandle.setAttribute('aria-label', `Move ${layer.name}`);
        dragHandle.title = 'Drag to reorder. Use arrow keys to move.';
        dragHandle.addEventListener('click', e => e.stopPropagation());
        dragHandle.addEventListener('keydown', e => {
            let toIndex = i;
            if (e.key === 'ArrowUp') toIndex = Math.min(layers.length - 1, i + 1);
            else if (e.key === 'ArrowDown') toIndex = Math.max(0, i - 1);
            else return;

            e.preventDefault();
            e.stopPropagation();
            if (toIndex === i) return;

            moveLayer(i, toIndex);
            const nextHandle = panel.querySelector(`.layer-item[data-index="${toIndex}"] .layer-drag-handle`);
            if (nextHandle) nextHandle.focus();
        });

        if (window.PointerEvent) {
            dragHandle.addEventListener('pointerdown', e => startLayerDrag(e, i, layerItem, panel));
        } else {
            dragHandle.addEventListener('mousedown', e => {
                startLayerDrag(mouseAsPointer(e), i, layerItem, panel);
            });
            dragHandle.addEventListener('touchstart', e => {
                e.preventDefault();
                const touch = e.changedTouches[0];
                startLayerDrag(touchAsPointer(touch), i, layerItem, panel);
            }, { passive: false });
            dragHandle.addEventListener('touchmove', e => {
                e.preventDefault();
                for (let touchIndex = 0; touchIndex < e.changedTouches.length; touchIndex++) {
                    updateLayerDrag(touchAsPointer(e.changedTouches[touchIndex]));
                }
            }, { passive: false });
            dragHandle.addEventListener('touchend', e => {
                e.preventDefault();
                for (let touchIndex = 0; touchIndex < e.changedTouches.length; touchIndex++) {
                    finishLayerDrag(touchAsPointer(e.changedTouches[touchIndex]));
                }
            }, { passive: false });
            dragHandle.addEventListener('touchcancel', e => {
                e.preventDefault();
                cancelLayerDrag();
            }, { passive: false });
        }

        layerItem.appendChild(dragHandle);

        panel.appendChild(layerItem);
    }
}

function touchAsPointer(touch) {
    return {
        type: 'touchstart',
        pointerId: touch.identifier,
        pointerType: 'touch',
        clientX: touch.clientX,
        clientY: touch.clientY,
        button: 0,
        preventDefault() {},
        stopPropagation() {}
    };
}

function mouseAsPointer(e, type = 'mousedown') {
    return {
        type,
        pointerId: 1,
        pointerType: 'mouse',
        button: e.button,
        clientX: e.clientX,
        clientY: e.clientY,
        preventDefault: () => e.preventDefault(),
        stopPropagation: () => e.stopPropagation()
    };
}

function startLayerDrag(e, index, layerItem, panel) {
    if (layerDragState || (e.button !== undefined && e.button !== 0) || e.isPrimary === false) return;

    e.preventDefault();
    e.stopPropagation();

    if (e.type === 'pointerdown' && typeof panel.setPointerCapture === 'function') {
        panel.setPointerCapture(e.pointerId);
    }

    const rect = layerItem.getBoundingClientRect();
    const preview = layerItem.cloneNode(true);
    preview.classList.add('layer-drag-preview');
    preview.setAttribute('aria-hidden', 'true');
    preview.style.width = `${rect.width}px`;

    layerItem.classList.add('layer-drag-placeholder');
    layerItem.setAttribute('aria-hidden', 'true');
    document.body.appendChild(preview);

    layerDragState = {
        pointerId: e.pointerId,
        fromIndex: index,
        panel,
        placeholder: layerItem,
        preview,
        scrollContainer: panel.closest('.sidebar-left')
    };
    updateLayerDrag(e, false);
}

function updateLayerDrag(e, updateDropTarget = true) {
    const state = layerDragState;
    if (!state || e.pointerId !== state.pointerId) return;
    if (e.preventDefault) e.preventDefault();

    const previewRect = state.preview.getBoundingClientRect();
    const left = Math.max(8, Math.min(e.clientX + 14, window.innerWidth - previewRect.width - 8));
    const top = Math.max(8, Math.min(e.clientY + 12, window.innerHeight - previewRect.height - 8));
    state.preview.style.left = `${left}px`;
    state.preview.style.top = `${top}px`;
    if (!updateDropTarget) return;

    const scrollRect = state.scrollContainer.getBoundingClientRect();
    if (e.clientY < scrollRect.top + 28) state.scrollContainer.scrollTop -= 12;
    else if (e.clientY > scrollRect.bottom - 28) state.scrollContainer.scrollTop += 12;

    const rows = Array.from(state.panel.children).filter(row => row !== state.placeholder);
    let beforeRow = null;
    for (const row of rows) {
        const rowRect = row.getBoundingClientRect();
        if (e.clientY < rowRect.top + rowRect.height / 2) {
            beforeRow = row;
            break;
        }
    }
    state.panel.insertBefore(state.placeholder, beforeRow || null);
}

function finishLayerDrag(e) {
    const state = layerDragState;
    if (!state || e.pointerId !== state.pointerId) return;

    const panelRect = state.panel.getBoundingClientRect();
    const scrollRect = state.scrollContainer.getBoundingClientRect();
    const isInsidePanel = e.clientX >= panelRect.left && e.clientX <= panelRect.right
        && e.clientY >= Math.max(panelRect.top, scrollRect.top)
        && e.clientY <= Math.min(panelRect.bottom, scrollRect.bottom);
    const displayIndex = Array.from(state.panel.children).indexOf(state.placeholder);
    const toIndex = layers.length - 1 - displayIndex;
    const fromIndex = state.fromIndex;

    layerDragState = null;
    state.preview.remove();

    if (isInsidePanel && fromIndex !== toIndex) {
        moveLayer(fromIndex, toIndex);
    } else {
        updateLayersPanel();
    }
}

function cancelLayerDrag(e) {
    if (!layerDragState || (e && e.pointerId !== layerDragState.pointerId)) return;

    const state = layerDragState;
    layerDragState = null;
    state.preview.remove();
    updateLayersPanel();
}

if (!window.PointerEvent) {
    window.addEventListener('mousemove', e => updateLayerDrag(mouseAsPointer(e, 'mousemove')));
    window.addEventListener('mouseup', e => finishLayerDrag(mouseAsPointer(e, 'mouseup')));
} else {
    window.addEventListener('pointermove', updateLayerDrag);
    window.addEventListener('pointerup', finishLayerDrag);
    window.addEventListener('pointercancel', cancelLayerDrag);
    window.addEventListener('lostpointercapture', cancelLayerDrag);
}

function selectLayer(index) {
    //saveState();

    currentLayerIndex = index;
    updateLayersPanel();

    updateCanvasAndPreview();
}

function setLayerOpacity(index, value) {
    setUnsavedProgress(true);
    layers[index].opacity = value / 100;
    updateCanvasAndPreview();
}

function toggleLayerVisibility(index, visible) {
    //saveState();

    setUnsavedProgress(true);
    layers[index].visible = visible;

    updateCanvasAndPreview();
}

function getCurrentLayer() {
    return layers[currentLayerIndex];
}

function moveLayer(fromIndex, toIndex) {
    saveState();

    const [movedLayer] = layers.splice(fromIndex, 1);
    layers.splice(toIndex, 0, movedLayer);

    if (currentLayerIndex === fromIndex) {
        currentLayerIndex = toIndex;
    } else if (fromIndex < toIndex && currentLayerIndex <= toIndex) {
        currentLayerIndex--;
    } else if (fromIndex > toIndex && currentLayerIndex >= toIndex) {
        currentLayerIndex++;
    }

    updateLayersPanel();
    updateCanvasAndPreview();
}

function setLayerColor(index, color) {
    saveState();

    const layer = layers[index];
    layer.color = color;

    const imageData = layer.ctx.getImageData(0, 0, layer.canvas.width, layer.canvas.height);
    const data = imageData.data;

    for (let i = 0; i < data.length; i += 4) {
        const alpha = data[i + 3];
        if (alpha > 0) {
            data[i] = parseInt(color.slice(1, 3), 16);
            data[i + 1] = parseInt(color.slice(3, 5), 16);
            data[i + 2] = parseInt(color.slice(5, 7), 16);
            data[i + 3] = alpha;
        }
    }

    layer.ctx.putImageData(imageData, 0, 0);
    updateCanvasAndPreview();
    updateLayersPanel();
}

function openLayerSettings(index, anchorEl) {
    closeLayerSettings();

    const layer = layers[index];
    if (!layer) return;

    // Create popup
    __layerSettingsPopup = document.createElement('div');
    __layerSettingsPopup.className = 'layer-settings-popup';
    __layerSettingsPopup.innerHTML = `
        <label class="ls-row"><span>Title</span><input type="text" class="ls-title" value="${escapeHtml(layer.name)}" /></label>
        <label class="ls-row"><span>Opacity</span><input type="range" class="ls-opacity" min="0" max="100" value="${Math.round(layer.opacity * 100)}" /></label>
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px;">
            <button type="button" class="btn-secondary ls-close">Close</button>
        </div>
    `;

    document.body.appendChild(__layerSettingsPopup);

    // Position popup near anchor
    const aRect = anchorEl.getBoundingClientRect();
    const popupRect = __layerSettingsPopup.getBoundingClientRect();
    let left = Math.min(window.innerWidth - popupRect.width - 8, aRect.right + 8);
    if (left < 8) left = 8;
    let top = aRect.top;
    if (top + popupRect.height > window.innerHeight - 8) {
        top = Math.max(8, aRect.top - popupRect.height - 8);
    }
    __layerSettingsPopup.style.left = `${left}px`;
    __layerSettingsPopup.style.top = `${top}px`;

    const titleInput = __layerSettingsPopup.querySelector('.ls-title');
    const opacityInput = __layerSettingsPopup.querySelector('.ls-opacity');
    const closeBtn = __layerSettingsPopup.querySelector('.ls-close');

    titleInput.addEventListener('input', (e) => {
        layer.name = e.target.value;
        setUnsavedProgress(true);
        const panel = document.getElementById('layersPanel');
        const titleElems = panel.querySelectorAll('.layer-item');
        titleElems.forEach(item => {
            if (parseInt(item.dataset.index, 10) === index) {
                const t = item.querySelector('.layer-title');
                if (t) t.textContent = layer.name;
            }
        });
    });

    opacityInput.addEventListener('input', (e) => {
        const val = parseInt(e.target.value, 10);
        setLayerOpacity(index, val);
    });

    closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeLayerSettings();
    });

    __layerSettingsOutsideListener = (ev) => {
        if (!__layerSettingsPopup) return;
        if (!__layerSettingsPopup.contains(ev.target) && ev.target !== anchorEl) {
            closeLayerSettings();
        }
    };
    document.addEventListener('mousedown', __layerSettingsOutsideListener);
}

function closeLayerSettings() {
    if (__layerSettingsPopup) {
        __layerSettingsPopup.remove();
        __layerSettingsPopup = null;
    }
    if (__layerSettingsOutsideListener) {
        document.removeEventListener('mousedown', __layerSettingsOutsideListener);
        __layerSettingsOutsideListener = null;
    }
}

function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": "&#39;" }[m]));
}

function normalizeSegmentCount(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return 12;

    const clamped = Math.min(MAX_SEGMENTS, Math.max(MIN_SEGMENTS, parsed));
    return MIN_SEGMENTS + Math.round((clamped - MIN_SEGMENTS) / SEGMENT_STEP) * SEGMENT_STEP;
}

function updateSegmentGeometry() {
    currentSegments = normalizeSegmentCount(currentSegments);
    const segments = currentSegments;
    const anglePerSegment = (Math.PI * 2) / segments;
    const segW = Math.tan(anglePerSegment) * SEGMENT_RADIUS_FACTOR / 6;
    segOffX = docWidth * segW;
}

function openColorPopup(initialColor) {
    closeColorPopup();

    // Create popup
    __colorPopup = document.createElement('div');
    __colorPopup.className = 'color-popup';
    __colorPopup.innerHTML = `
        <div>
            <h3>Pick a color</h3>
        </div>

        <div id="picker" style="margin-top:8px;"></div>

        <div class="color-row">
            <input type="text" id="color-text" placeholder="#rrggbb" />
            <div id="color-swatch" class="color-swatch" title="Selected color"></div>
        </div>

        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px;">
            <button class="btn-secondary" onclick="applyColor()">OK</button>
            <button class="btn-secondary" onclick="closeColorPopup()">Cancel</button>
        </div>
    `;

    document.body.appendChild(__colorPopup);

    const pickerEl = __colorPopup.querySelector('#picker');
    __colorPicker = new iro.ColorPicker(pickerEl, {
        width: 240,
        color: initialColor,
    });

    const colorTextInput = __colorPopup.querySelector('#color-text');
    colorTextInput.value = initialColor;

    const colorSwatch = __colorPopup.querySelector('#color-swatch');
    colorSwatch.style.backgroundColor = initialColor;

    __colorPicker.on('color:change', (color) => {
        const hex = color.hexString;
        colorTextInput.value = hex;
        colorSwatch.style.backgroundColor = hex;
    });

    colorTextInput.addEventListener('input', (e) => {
        const val = e.target.value;
        if (val.match(/^#([0-9a-fA-F]{6})$/)) {
            __colorPicker.color.set(val);
        }
    });

    colorTextInput.addEventListener('blur', (e) => {
        const val = e.target.value;
        if (val.match(/^#([0-9a-fA-F]{6})$/)) {
            __colorPicker.color.set(val);
        } else {
            e.target.value = __colorPicker.color.hexString;
        }
    });

    colorTextInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.target.blur();
        }
    });

    __colorOutsideListener = (ev) => {
        if (!__colorPopup) return;
        if (!__colorPopup.contains(ev.target)) {
            closeColorPopup();
        }
    };
    document.addEventListener('mousedown', __colorOutsideListener);
}

function closeColorPopup() {
    if (__colorPopup) {
        __colorPopup.remove();
        __colorPopup = null;
    }
    if (__colorOutsideListener) {
        document.removeEventListener('mousedown', __colorOutsideListener);
        __colorOutsideListener = null;
    }
}

function applyColor() {
    if (cpLayerIndex === -1) {
        canvasBgColor = __colorPicker.color.hexString;
        const bgColorBtn = document.getElementById('bg-color-btn');
        bgColorBtn.style.backgroundColor = canvasBgColor;
        updateCanvasAndPreview();
    } else {
        setLayerColor(cpLayerIndex, __colorPicker.color.hexString);
    }
    closeColorPopup();
}

// --- Undo/Redo ---
function saveState() {
    const state = getCurrentState();
    if (!hasUnsavedProgress) {
        lastSavedState = state;
    }
    setUnsavedProgress(true);
    undoStack.push(state);
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack.length = 0;
}

function getCurrentState() {
    const state = {
        segments: currentSegments,
        //selectedLayer: currentLayerIndex,
        layers: layers.map(layer => ({
            name: layer.name,
            opacity: layer.opacity,
            //visible: layer.visible,
            color: layer.color,
            imgData: layer.ctx.getImageData(0, 0, drawingCanvas.width, drawingCanvas.height)
        }))
    }
    return state;
}

function restoreState(state) {
    currentSegments = normalizeSegmentCount(state.segments);
    updateSegmentGeometry();

    // Speichere current Layer
    const tempLayer = currentLayerIndex;

    // Speichere welche Layer visible sind
    const layers_visible_dict = new Map();
    for (let i = 0; i < layers.length; i++) {
        layers_visible_dict.set(layers[i].name, layers[i].visible);
    }

    // Entferne existierende Layer
    layers = [];
    const layersPanel = document.getElementById('layersPanel');
    if (layersPanel) layersPanel.innerHTML = '';

    // Erstelle Layer aus state
    for (let i = 0; i < state.layers.length; i++) {
        const layer = state.layers[i];
        const c = document.createElement('canvas');
        c.width = drawingCanvas.width;
        c.height = drawingCanvas.height;
        const ctx = c.getContext('2d');
        ctx.putImageData(layer.imgData, 0, 0);
        const visible = layers_visible_dict.get(layer.name);
        addLayer(layer.name, layer.opacity, visible, layer.color, c, true);
    }

    currentLayerIndex = tempLayer;
    setUnsavedProgress(lastSavedState != state);

    updateLayersPanel();
    updateCanvasAndPreview();
}

function undo() {
    if (undoStack.length === 0) return;
    const currentState = getCurrentState();
    redoStack.push(currentState);
    const previousState = undoStack.pop();
    restoreState(previousState);
}

function redo() {
    if (redoStack.length === 0) return;
    const currentState = getCurrentState();
    undoStack.push(currentState);
    const nextState = redoStack.pop();
    restoreState(nextState);
}

function resetUndoRedo() {
    undoStack.length = 0;
    redoStack.length = 0;
}

function getSegmentInfo() {
    const segments = currentSegments;
    const cx = drawingCanvas.width / 2 - (segOffX || 0);
    const cy = drawingCanvas.height / 2 + (segOffY || 0);
    const radius = Math.min(drawingCanvas.width, drawingCanvas.height) * 0.5 * SEGMENT_RADIUS_FACTOR;
    const anglePerSegment = (Math.PI * 2) / segments;
    const startAngle = -Math.PI / 2;
    return { segments, cx, cy, radius, anglePerSegment, startAngle };
}

function applySegmentClip(ctx) {
    const info = getSegmentInfo();
    ctx.beginPath();
    ctx.moveTo(info.cx, info.cy);
    ctx.lineTo(
        info.cx + info.radius * Math.cos(info.startAngle),
        info.cy + info.radius * Math.sin(info.startAngle)
    );
    ctx.arc(info.cx, info.cy, info.radius, info.startAngle, info.startAngle + info.anglePerSegment);
    ctx.closePath();
    ctx.clip();
}

function isPointInSegment(x, y) {
    const info = getSegmentInfo();
    const dx = x - info.cx;
    const dy = y - info.cy;
    const dist = Math.hypot(dx, dy);
    if (dist > info.radius) return false;

    let angle = Math.atan2(dy, dx);
    let rel = angle - info.startAngle;
    while (rel < 0) rel += Math.PI * 2;
    while (rel >= Math.PI * 2) rel -= Math.PI * 2;

    return rel >= 0 && rel <= info.anglePerSegment;
}

function hslToHex(hsl) {
    const hslRegex = /hsl\((\d+),\s*(\d+)%\,\s*(\d+)%\)/i;
    const match = hsl.match(hslRegex);
    if (!match) return '#2d7a8f';
    const h = parseInt(match[1]) / 360;
    const s = parseInt(match[2]) / 100;
    const l = parseInt(match[3]) / 100;
    let r, g, b;
    if (s === 0) r = g = b = l;
    else {
        const hue2rgb = (p, q, t) => {
            if (t < 0) t += 1;
            if (t > 1) t -= 1;
            if (t < 1 / 6) return p + (q - p) * 6 * t;
            if (t < 1 / 2) return q;
            if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
            return p;
        };
        const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
        const p = 2 * l - q;
        r = hue2rgb(p, q, h + 1 / 3);
        g = hue2rgb(p, q, h);
        b = hue2rgb(p, q, h - 1 / 3);
    }
    return '#' + Math.round(r * 255).toString(16).padStart(2, '0') +
        Math.round(g * 255).toString(16).padStart(2, '0') +
        Math.round(b * 255).toString(16).padStart(2, '0');
}

function hexToHsl(hex) {
    var result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    var r = parseInt(result[1], 16);
    var g = parseInt(result[2], 16);
    var b = parseInt(result[3], 16);
    var cssString = '';
    r /= 255, g /= 255, b /= 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    var h, s, l = (max + min) / 2;
    if (max == min) {
        h = s = 0; // achromatic
    } else {
        var d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        switch (max) {
            case r: h = (g - b) / d + (g < b ? 6 : 0); break;
            case g: h = (b - r) / d + 2; break;
            case b: h = (r - g) / d + 4; break;
        }
        h /= 6;
    }

    h = Math.round(h * 360);
    s = Math.round(s * 100);
    l = Math.round(l * 100);

    return { h, s, l };
}

function clampPan() {
    const viewport = document.getElementById('canvasViewport');
    const viewW = viewport.clientWidth;
    const viewH = viewport.clientHeight;

    const canvasRect = drawingCanvas.getBoundingClientRect();
    const canvasW = canvasRect.width;
    const canvasH = canvasRect.height;

    const panRangeX = canvasW / 2;
    const panRangeY = canvasH / 2;

    offsetX = Math.max(-panRangeX, Math.min(panRangeX, offsetX));
    offsetY = Math.max(-panRangeY, Math.min(panRangeY, offsetY));
    updateTransformStyle();
}

// Flood Fill (Boundary fill with alpha-tolerance and segment check)
function floodFill(x, y, fillColor) {
    const currentLayer = getCurrentLayer();
    const ctx = currentLayer.ctx;
    const width = drawingCanvas.width;
    const height = drawingCanvas.height;

    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;

    const startIndex = (y * width + x) * 4;
    const startAlpha = data[startIndex + 3];

    const ALPHA_THRESHOLD = 200; // anti-alias tolerance
    if (startAlpha > ALPHA_THRESHOLD) return;

    const [fillR, fillG, fillB] = hexToRgb(fillColor);
    const fillA = 255;

    const stack = [[x, y]];
    const visited = new Uint8Array(width * height);

    const maxPixels = 2000000;
    let filled = 0;

    while (stack.length > 0) {
        const [cx, cy] = stack.pop();
        const vi = cy * width + cx;
        const i = vi * 4;

        if (visited[vi]) continue;
        visited[vi] = 1;

        const alpha = data[i + 3];

        if (alpha > ALPHA_THRESHOLD) continue;
        if (!isPointInSegment(cx, cy)) continue;

        data[i] = fillR;
        data[i + 1] = fillG;
        data[i + 2] = fillB;
        data[i + 3] = fillA;

        filled++;
        if (filled > maxPixels) break;

        if (cx > 0) stack.push([cx - 1, cy]);
        if (cx < width - 1) stack.push([cx + 1, cy]);
        if (cy > 0) stack.push([cx, cy - 1]);
        if (cy < height - 1) stack.push([cx, cy + 1]);
    }

    ctx.putImageData(imageData, 0, 0);
    updateCanvasAndPreview();
}

function cutDetachedAreas() {
    const layer = getCurrentLayer();
    if (!layer) return;

    const w = drawingCanvas.width;
    const h = drawingCanvas.height;
    const img = layer.ctx.getImageData(0, 0, w, h);
    const data = img.data;

    const ALPHA_T = 20; // ähnlich deiner floodFill-Toleranz
    const visited = new Uint8Array(w * h);

    let largestComp = null; // {count, pixels: Uint32Array/Array}
    const comps = [];       // speichert alle komponenten pixel-indizes

    const stack = [];

    function alphaAt(idx) {
        return data[idx * 4 + 3];
    }

    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const idx = y * w + x;
            if (visited[idx]) continue;
            if (alphaAt(idx) < ALPHA_T) continue;

            // neue Komponente floodfill
            let count = 0;
            const pixels = []; // idx list

            stack.length = 0;
            stack.push(idx);
            visited[idx] = 1;

            while (stack.length) {
                const cur = stack.pop();
                pixels.push(cur);
                count++;

                const cx = cur % w;
                const cy = (cur / w) | 0;

                // 4-neighborhood
                const n1 = cx > 0 ? cur - 1 : -1;
                const n2 = cx < w - 1 ? cur + 1 : -1;
                const n3 = cy > 0 ? cur - w : -1;
                const n4 = cy < h - 1 ? cur + w : -1;

                if (n1 !== -1 && !visited[n1] && alphaAt(n1) >= ALPHA_T) { visited[n1] = 1; stack.push(n1); }
                if (n2 !== -1 && !visited[n2] && alphaAt(n2) >= ALPHA_T) { visited[n2] = 1; stack.push(n2); }
                if (n3 !== -1 && !visited[n3] && alphaAt(n3) >= ALPHA_T) { visited[n3] = 1; stack.push(n3); }
                if (n4 !== -1 && !visited[n4] && alphaAt(n4) >= ALPHA_T) { visited[n4] = 1; stack.push(n4); }
            }

            const comp = { count, pixels };
            comps.push(comp);
            if (!largestComp || comp.count > largestComp.count) largestComp = comp;
        }
    }

    // 0 oder 1 Komponente => nichts abgetrennt
    if (!largestComp || comps.length <= 1) return;

    // alle außer der größten löschen
    // optional: saveState() hier, aber du machst saveState bereits am gesture-start
    for (const comp of comps) {
        if (comp === largestComp) continue;
        for (const p of comp.pixels) {
            const i = p * 4;
            data[i + 3] = 0; // alpha 0 => gelöscht
            // RGB muss nicht zwingend genullt werden
        }
    }

    layer.ctx.putImageData(img, 0, 0);
}

function hexToRgb(hex) {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result ? [parseInt(result[1], 16), parseInt(result[2], 16), parseInt(result[3], 16), 255] : [0, 0, 0, 255];
}

function clearDrawing() {
    saveState();
    const currentLayer = getCurrentLayer();
    const layerCtx = currentLayer.ctx;
    layerCtx.clearRect(0, 0, currentLayer.canvas.width, currentLayer.canvas.height);
    layerCtx.save();
    applySegmentClip(layerCtx);
    layerCtx.fillStyle = currentLayer.color;
    layerCtx.fillRect(0, 0, currentLayer.canvas.width, currentLayer.canvas.height);
    layerCtx.restore();

    updateCanvasAndPreview();
}

function openNewProjectPopup() {
    closeNewProjectPopup();
    closeExportPopup();
    closeImportPopup();
    closeProjectsPopup();

    const initialSegments = currentSegments;
    __newProjectPopup = document.createElement('div');
    __newProjectPopup.className = 'export-popup';
    __newProjectPopup.setAttribute('role', 'dialog');
    __newProjectPopup.setAttribute('aria-modal', 'true');
    __newProjectPopup.setAttribute('aria-labelledby', 'new-project-heading');
    __newProjectPopup.innerHTML = `
        <h3 id="new-project-heading">New image</h3>
        <label for="new-project-title">Image name</label>
        <input type="text" id="new-project-title" placeholder="Untitled" style="width: 100%;" />
        <label for="new-project-segments">Number of segments: <output id="new-project-segments-value">${initialSegments}</output></label>
        <input type="range" id="new-project-segments" min="${MIN_SEGMENTS}" max="${MAX_SEGMENTS}" step="${SEGMENT_STEP}" value="${initialSegments}" style="width: 100%;" />
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px;">
            <button type="button" class="btn-secondary" data-action="cancel">Cancel</button>
            <button type="button" class="btn-primary" data-action="create">Create</button>
        </div>
    `;

    document.body.appendChild(__newProjectPopup);

    const titleInput = __newProjectPopup.querySelector('#new-project-title');
    const newSegmentsInput = __newProjectPopup.querySelector('#new-project-segments');
    const newSegmentsValue = __newProjectPopup.querySelector('#new-project-segments-value');
    const createButton = __newProjectPopup.querySelector('[data-action="create"]');
    const cancelButton = __newProjectPopup.querySelector('[data-action="cancel"]');

    const createProject = () => {
        if (hasUnsavedProgress && !confirm('Unsaved progress will be lost. Do you want to continue?')) return;

        startNewProject(titleInput.value, Number(newSegmentsInput.value));
        closeNewProjectPopup();
    };

    newSegmentsInput.addEventListener('input', () => {
        newSegmentsValue.textContent = newSegmentsInput.value;
    });
    createButton.addEventListener('click', createProject);
    cancelButton.addEventListener('click', closeNewProjectPopup);
    titleInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') createProject();
        if (event.key === 'Escape') closeNewProjectPopup();
    });

    __newProjectOutsideListener = (event) => {
        if (__newProjectPopup && !__newProjectPopup.contains(event.target)) {
            closeNewProjectPopup();
        }
    };
    document.addEventListener('mousedown', __newProjectOutsideListener);
    titleInput.focus();
}

function closeNewProjectPopup() {
    if (__newProjectPopup) {
        __newProjectPopup.remove();
        __newProjectPopup = null;
    }
    if (__newProjectOutsideListener) {
        document.removeEventListener('mousedown', __newProjectOutsideListener);
        __newProjectOutsideListener = null;
    }
}

function startNewProject(name, segmentCount) {
    currentSegments = normalizeSegmentCount(segmentCount);
    updateSegmentGeometry();

    layers = [];
    currentLayerIndex = 0;
    const layersPanel = document.getElementById('layersPanel');
    if (layersPanel) layersPanel.innerHTML = '';

    projectTitle = name.trim() || 'Untitled';
    loadedProjectTitle = '';
    addLayer('Layer 1', 0.5, true, null, null, true);

    resetUndoRedo();
    setUnsavedProgress(false);
    updateCanvasAndPreview();
    updateTransformStyle();
}

function openImageFullscreen(src) {
    // Overlay
    const overlay = document.createElement('div');
    overlay.id = 'previewFullscreenOverlay';
    overlay.style.cssText = `
    position: fixed;
    inset: 0;
    z-index: 999999;
    background: rgba(0,0,0,0.85);
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: zoom-out;
  `;

    const img = document.createElement('img');
    img.src = src;
    img.alt = 'Preview fullscreen';
    img.style.cssText = `
    max-width: 100vw;
    max-height: 100vh;
    object-fit: contain;
    background: #fff;
  `;

    overlay.appendChild(img);
    document.body.appendChild(overlay);

    const onKeyDown = (e) => {
        if (e.key === 'Escape') close();
    };

    const close = () => {
        document.removeEventListener('keydown', onKeyDown);
        overlay.remove();
    };

    document.addEventListener('keydown', onKeyDown);
    overlay.addEventListener('click', close);
}

// Save / load
function buildCurrentProjectObject(name) {
    return {
        schemaVersion: 1,
        meta: {
            name: name,
            exportedAt: new Date().toISOString(),
        },
        settings: {
            segments: currentSegments,
        },
        layers: layers.map((layer, idx) => {
            const dataURL = layer.canvas.toDataURL('image/png');
            return {
                idx: idx,
                name: layer.name,
                opacity: layer.opacity,
                visible: layer.visible,
                color: layer.color,
                image: dataURL
            };
        }),
        preview: drawingCanvas.toDataURL('image/png')
    };
}

function openProjectDB() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(IDB_DB_NAME, 1);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function idbGet(key) {
    const db = await openProjectDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const store = tx.objectStore(IDB_STORE);
        const r = store.get(key);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
    });
}

async function idbPut(key, value) {
    const db = await openProjectDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        const store = tx.objectStore(IDB_STORE);
        store.put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

async function idbDelete(key) {
    const db = await openProjectDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        const store = tx.objectStore(IDB_STORE);

        store.delete(key);

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

async function getAllKeys() {
    const db = await openProjectDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readonly");
        const store = tx.objectStore(IDB_STORE);

        const req = store.getAllKeys();
        req.onsuccess = () => resolve(req.result); // Array der Keys
        req.onerror = () => reject(req.error);
    });
}

async function isKeyUsed(key) {
    const keys = await getAllKeys();

    if (keys.includes(key)) {
        return true;
    } else {
        return false;
    }
}

async function saveProjectInBrowser() {
    try {
        if (projectTitle === '') {
            alert('Project title is needed');
            return;
        } else if (projectTitle !== loadedProjectTitle) {
            const used = await isKeyUsed(projectTitle);
            if (used && !confirm('Title is already used.\nOther project will be overwritten!')) {
                return;
            }
        }
        const project = buildCurrentProjectObject(projectTitle);
        await idbPut(projectTitle, project);
        setUnsavedProgress(false);
        closeExportPopup();
    } catch (err) {
        console.error(err);
        alert('Saving in browser failed.');
    }
}

async function loadProjectFromBrowser(key) {
    try {
        const project = await idbGet(key);
        if (!project) {
            alert('No saved project found in browser.');
            return;
        }
        if (!await loadProject(project)) return;
        closeProjectsPopup();
    } catch (err) {
        console.error(err);
        alert('Loading from browser failed.');
    }
    closeImportPopup();
}

async function loadProject(project) {
    // Bestätigung vom user
    if (hasUnsavedProgress && !confirm('The current project will be overwritten\nAre you sure you want to continue?')) return false;

    // Grundvalidierung
    if (!project || !project.meta) throw new Error('Ungültiges Projektformat');

    // Setze UI-Werte
    if (project.settings) {
        const s = project.settings;
        currentSegments = normalizeSegmentCount(s.segments);
        updateSegmentGeometry();
    }

    // Entferne existierende Layer
    layers = [];
    const layersPanel = document.getElementById('layersPanel');
    if (layersPanel) layersPanel.innerHTML = '';

    // Erstelle Layer aus project.layers
    if (Array.isArray(project.layers)) {
        // lade alle Bilder (Promises)
        const promises = project.layers.map((layerMeta, idx) => createLayerFromDataURL(layerMeta, idx));
        await Promise.all(promises);
    }

    projectTitle = project.meta.name;
    loadedProjectTitle = project.meta.name;
    setUnsavedProgress(false);

    updateLayersPanel();
    updateCanvasAndPreview();
    updateTransformStyle();
    resetUndoRedo();
    return true;
}

function createLayerFromDataURL(layerMeta, idx) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            // Erstelle Canvas für die Layer (gleiche Größe wie Haupt-Canvas)
            const c = document.createElement('canvas');
            c.width = drawingCanvas.width;
            c.height = drawingCanvas.height;
            const ctx = c.getContext('2d');

            // Zeichne die geladene Bild-DataURL (skaliere falls nötig)
            ctx.clearRect(0, 0, c.width, c.height);
            // Falls das gespeicherte Bild dieselbe Größe hat: direkt zeichnen
            // sonst skaliere proportional
            const scale = Math.min(c.width / img.width, c.height / img.height);
            const w = img.width * scale;
            const h = img.height * scale;
            ctx.drawImage(img, 0, 0, img.width, img.height, 0, 0, w, h);

            addLayer(layerMeta.name, layerMeta.opacity, layerMeta.visible, layerMeta.color, c);

            resolve();
        };
        img.onerror = (e) => reject(new Error('Bild konnte nicht geladen werden'));
        img.src = layerMeta.image;
    });
}

function importProject() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        try {
            const text = await f.text();
            const project = JSON.parse(text);
            await loadProject(project);
        } catch (err) {
            console.error(err);
            alert('Fehler beim Laden der Datei. Ist es eine gültige Projekt-JSON?');
        }
    };
    input.click();

    closeImportPopup();
}

async function exportAsJSON() {
    let filename;
    if (projectTitle === '') {
        alert('Project title is needed');
        return;
    } else {
        filename = `${projectTitle}.json`
    }
    const project = buildCurrentProjectObject(projectTitle);

    const blob = new Blob([JSON.stringify(project)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);

    setUnsavedProgress(false);
    closeExportPopup();
}

function exportAsPNG() {
    let filename;
    if (projectTitle === '') {
        filename = 'preview.png'
    } else {
        filename = `${projectTitle}_preview.png`
    }
    const link = document.createElement('a');
    link.download = filename;
    link.href = previewCanvas.toDataURL();
    link.click();

    closeExportPopup();
}

function exportLayersAsPNG() {
    const layerCount = layers.length;

    // 1️⃣ Raster berechnen (möglichst quadratisch)
    const columns = Math.ceil(Math.sqrt(layerCount));
    const rows = Math.ceil(layerCount / columns);

    // 2️⃣ Layer-Größe (alle gleich angenommen)
    const layerWidth = layers[0].canvas.width;
    const layerHeight = layers[0].canvas.height;

    // 3️⃣ Export-Canvas erstellen
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = columns * layerWidth;
    exportCanvas.height = rows * layerHeight;

    const ctx = exportCanvas.getContext('2d');
    ctx.clearRect(0, 0, exportCanvas.width, exportCanvas.height);

    // Optional: Hintergrundfarbe
    ctx.fillStyle = '#00000000'; // transparent
    ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);

    // 4️⃣ Layer ins Raster zeichnen
    layers.forEach((layer, index) => {
        if (layer.visible === false) return; // optional: unsichtbare überspringen

        const col = index % columns;
        const row = Math.floor(index / columns);

        const x = col * layerWidth;
        const y = row * layerHeight;

        ctx.globalAlpha = layer.opacity ?? 1;
        ctx.drawImage(layer.canvas, x, y);

        ctx.fillStyle = 'white';
        ctx.font = '64px sans-serif';
        ctx.fillText(layer.name ?? `Layer ${index + 1}`, x + 10, y + 50);
    });

    ctx.globalAlpha = 1;

    // 5️⃣ Download auslösen
    const dataURL = exportCanvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataURL;
    let filename;
    if (projectTitle === '') {
        filename = 'layers.png'
    } else {
        filename = `${projectTitle}_layers.png`
    }
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();

    closeExportPopup();
}

function openExportPopup() {
    closeExportPopup();

    // Create popup
    __exportPopup = document.createElement('div');
    __exportPopup.className = 'export-popup';
    __exportPopup.innerHTML = `
        <div>
            <h3>Export</h3>
        </div>

        <div>
            <input type="text" id="project-title" placeholder="Project title" />
        </div>

        <div class="export-options" style="display: grid; grid-template-columns: repeat(1, 1fr); gap: 8px; margin-top: 8px; margin-bottom: 8px;">
            <button class="btn-secondary" onclick="saveProjectInBrowser()">Save project in browser</button>
            <button class="btn-secondary" onclick="exportAsJSON()">Export project (.json)</button>
            <button class="btn-secondary" onclick="exportAsPNG()">Export preview (.png)</button>
            <button class="btn-secondary" onclick="exportLayersAsPNG()">Export layers (.png)</button>
        </div>
                    
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px;">
            <button class="btn-secondary" onclick="closeExportPopup()">Close</button>
        </div>
    `;

    const titleText = __exportPopup.querySelector('#project-title');
    titleText.value = projectTitle;
    titleText.addEventListener('blur', (e) => {
        if (projectTitle !== titleText.value) {
            projectTitle = titleText.value;
            setUnsavedProgress(true);
        }
    });
    titleText.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.target.blur();
        }
    });

    document.body.appendChild(__exportPopup);

    __exportOutsideListener = (ev) => {
        if (!__exportPopup) return;
        if (!__exportPopup.contains(ev.target)) {
            closeExportPopup();
        }
    };
    document.addEventListener('mousedown', __exportOutsideListener);
}

function closeExportPopup() {
    if (__exportPopup) {
        __exportPopup.remove();
        __exportPopup = null;
    }
    if (__exportOutsideListener) {
        document.removeEventListener('mousedown', __exportOutsideListener);
        __exportOutsideListener = null;
    }
}

function openImportPopup() {
    closeImportPopup();

    // Create popup
    __importPopup = document.createElement('div');
    __importPopup.className = 'export-popup';
    __importPopup.innerHTML = `
        <div>
            <h3>Import</h3>
        </div>

        <div class="export-options" style="display: grid; grid-template-columns: repeat(1, 1fr); gap: 8px; margin-top: 8px; margin-bottom: 8px;">
            <button class="btn-secondary" onclick="openProjectsPopup()">Load project from browser</button>
            <button class="btn-secondary" onclick="importProject()">Import project (.json)</button>
        </div>
                    
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px;">
            <button class="btn-secondary" onclick="closeImportPopup()">Close</button>
        </div>
    `;

    document.body.appendChild(__importPopup);

    __importOutsideListener = (ev) => {
        if (!__importPopup) return;
        if (!__importPopup.contains(ev.target)) {
            closeImportPopup();
        }
    };
    document.addEventListener('mousedown', __importOutsideListener);
}

function closeImportPopup() {
    if (__importPopup) {
        __importPopup.remove();
        __importPopup = null;
    }
    if (__importOutsideListener) {
        document.removeEventListener('mousedown', __importOutsideListener);
        __importOutsideListener = null;
    }
}

async function openProjectsPopup() {
    closeProjectsPopup();

    __projectsPopup = document.createElement("div");
    __projectsPopup.className = "export-popup";
    __projectsPopup.innerHTML = `
    <div>
        <h3>Projects</h3>

        <div style="display:flex; gap:8px; align-items:center; margin-top:8px;">
            <input id="projects-search"
                type="text"
                placeholder="Search projects…"
                style="flex:1; padding:8px; border-radius:8px; border:1px solid rgba(0,0,0,.2);" />
            <button class="btn-secondary" id="projects-search-clear" type="button">Clear</button>
        </div>

        <div id="projects-scroll"
            style="
                max-height: 60vh;
                overflow-y: auto;
                display: flex;
                flex-direction: column;
                gap: 8px;
                padding: 12px;
                margin-top: 8px;
                margin-bottom: 8px;
            ">
            <div style="opacity:.8">Loading…</div>
        </div>

        <div style="display:flex; gap:8px; justify-content:flex-end; margin-top:8px">
            <button class="btn-secondary" id="projects-close-btn">Close</button>
        </div>
    </div>
  `;

    document.body.appendChild(__projectsPopup);

    const listEl = __projectsPopup.querySelector("#projects-scroll");
    const closeBtn = __projectsPopup.querySelector("#projects-close-btn");
    const searchEl = __projectsPopup.querySelector("#projects-search");
    const clearEl = __projectsPopup.querySelector("#projects-search-clear");

    closeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        closeProjectsPopup();
    });

    const normalize = (s) =>
        String(s ?? "")
            .toLowerCase()
            .trim();

    const formatDate = (iso) => {
        if (!iso) return "—";
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString();
    };

    let allProjects = [];     // { key, project }[]
    let currentQuery = "";

    const renderList = () => {
        const q = normalize(currentQuery);

        const filtered = !q
            ? allProjects
            : allProjects.filter(({ key, project }) => {
                const name = project?.meta?.name ?? "";
                return normalize(key).includes(q) || normalize(name).includes(q);
            });

        if (filtered.length === 0) {
            listEl.innerHTML = `<div style="opacity:.8">No matching projects.</div>`;
            return;
        }

        listEl.innerHTML = "";

        for (const { key, project } of filtered) {
            const previewSrc = project?.preview || "";

            const row = document.createElement("div");
            row.style.display = "flex";
            row.style.alignItems = "center";
            row.style.gap = "10px";
            row.style.padding = "8px";
            row.style.border = "1px solid rgba(0,0,0,.15)";
            row.style.borderRadius = "8px";

            const img = document.createElement("img");
            img.src = previewSrc;
            img.alt = "preview";
            img.style.width = "72px";
            img.style.height = "72px";
            img.style.objectFit = "contain";
            img.style.background = "rgba(0,0,0,.03)";
            img.style.borderRadius = "6px";
            img.style.flex = "0 0 auto";

            const content = document.createElement("div");
            content.style.flex = "1";
            content.style.alignItems = "center";

            const meta = document.createElement("div");
            meta.style.flex = "1";
            meta.style.minWidth = "100px";
            meta.style.marginBottom = "8px";

            const title = document.createElement("div");
            title.textContent = key;
            title.style.fontWeight = "600";
            title.style.whiteSpace = "nowrap";
            title.style.overflow = "hidden";
            title.style.textOverflow = "ellipsis";

            const date = document.createElement("div");
            date.style.opacity = "0.8";
            date.style.fontSize = "12px";
            date.textContent = `Last saved: ${formatDate(project?.meta?.exportedAt)}`;

            meta.appendChild(title);
            meta.appendChild(date);

            const actions = document.createElement("div");
            actions.style.display = "flex";
            actions.style.gap = "8px";
            actions.style.flex = "0 0 auto";

            const loadBtn = document.createElement("button");
            loadBtn.className = "btn-secondary";
            loadBtn.type = "button";
            loadBtn.textContent = "Load";
            loadBtn.addEventListener("click", async (e) => {
                e.stopPropagation();
                await loadProjectFromBrowser(key);
            });

            const delBtn = document.createElement("button");
            delBtn.className = "btn-secondary";
            delBtn.type = "button";
            delBtn.textContent = "Delete";
            delBtn.addEventListener("click", async (e) => {
                e.stopPropagation();
                if (!confirm(`Delete project ${key}?`)) return;
                await idbDelete(key);
                await refreshList();     // lädt allProjects neu, Suchfilter bleibt aktiv
            });

            actions.appendChild(loadBtn);
            actions.appendChild(delBtn);

            content.appendChild(meta);
            content.appendChild(actions);

            row.appendChild(img);
            row.appendChild(content);
            listEl.appendChild(row);
        }
    };

    const refreshList = async () => {
        listEl.innerHTML = `<div style="opacity:.8">Loading…</div>`;

        const keys = await getAllKeys();
        const entries = await Promise.all(
            keys.map(async (key) => {
                const project = await idbGet(key);
                return { key, project };
            })
        );

        allProjects = entries
            .filter((e) => e && e.project && e.project.meta)
            .sort((a, b) => {
                const da = new Date(a.project?.meta?.exportedAt || 0).getTime();
                const db = new Date(b.project?.meta?.exportedAt || 0).getTime();
                return db - da;
            });

        if (allProjects.length === 0) {
            listEl.innerHTML = `<div style="opacity:.8">No saved projects found.</div>`;
            return;
        }

        renderList();
    };

    searchEl.addEventListener("input", () => {
        currentQuery = searchEl.value;
        renderList();
    });

    clearEl.addEventListener("click", () => {
        searchEl.value = "";
        currentQuery = "";
        renderList();
    });

    await refreshList();

    __projectsOutsideListener = (ev) => {
        if (!__projectsPopup) return;
        if (!__projectsPopup.contains(ev.target)) closeProjectsPopup();
    };
    document.addEventListener("mousedown", __projectsOutsideListener);
}

function closeProjectsPopup() {
    if (__projectsPopup) {
        __projectsPopup.remove();
        __projectsPopup = null;
    }
    if (__projectsOutsideListener) {
        document.removeEventListener('mousedown', __projectsOutsideListener);
        __projectsOutsideListener = null;
    }
}

function setTool(tool) {
    currentTool = tool;
    document.querySelectorAll('[id^="tool"]').forEach(btn => {
        btn.style.background = '';
        btn.style.color = '';
    });
    const id = 'tool' + tool.charAt(0).toUpperCase() + tool.slice(1);
    const el = document.getElementById(id);
    if (el) { el.style.background = 'var(--color-primary)'; el.style.color = 'white'; }
}

// Initialisierung
function initialize() {
    drawingCanvas.width = docWidth;
    drawingCanvas.height = docHeight;

    updateSegmentGeometry();
    segOffY = docHeight * SEGMENT_RADIUS_FACTOR / 4;

    previewCanvas.width = docWidth;
    previewCanvas.height = docHeight;

    // set CSS backgrounds
    drawingCanvas.style.backgroundColor = 'white';
    previewCanvas.style.backgroundColor = 'white';
    const bgColorBtn = document.getElementById('bg-color-btn');
    bgColorBtn.style.backgroundColor = 'white';

    // Größe des Viewports an Fenster anpassen, dann Canvas-Buffer setzen
    adjustCanvasViewportSize();
    resizeDrawingCanvas();

    // Preview Click to fullscreen
    if (previewCanvas) {
        previewCanvas.style.cursor = 'zoom-in';

        previewCanvas.addEventListener('click', () => {
            openImageFullscreen(previewCanvas.toDataURL('image/png'));
        });
    }

    layers = [];
    addLayer('Layer 1', 0.5, true, null, null, true);
    currentLayerIndex = 0;
    updateLayersPanel();
    updateCanvasAndPreview();
    updateTransformStyle();

    resetUndoRedo();
    setUnsavedProgress(false);
}

function syncUIStateFromDOM() {
    // TOOL SIZE
    const toolSizeSlider = document.getElementById('brushSize');
    const toolSizeLabel = document.getElementById('brushValue');
    if (toolSizeSlider && toolSizeLabel) {
        const value = Number(toolSizeSlider.value);
        toolSizeLabel.textContent = value;
        currentToolSize = value;
    }

    // CHECKBOXEN
    const showGuidesCheckbox = document.getElementById('showGuides');
    if (showGuidesCheckbox) {
        showGuides = showGuidesCheckbox.checked;
    }

    if (selectedLayerOpacityInput) {
        selectedLayerOpacity = Number(selectedLayerOpacityInput.value);
    }
    if (otherLayerOpacityInput) {
        otherLayerOpacity = Number(otherLayerOpacityInput.value);
    }

    const autoDeleteDetachedCheckbox = document.getElementById('autoDeleteDetached');
    if (autoDeleteDetachedCheckbox) {
        autoDeleteDetached = autoDeleteDetachedCheckbox.checked;
    }

    blockTouchDrawing = blockTouchDrawingInput.checked;

    updateCanvasAndPreview();
}

// --- Pointer event handlers ---
function beginDrawing(e) {
    saveState();
    isDrawing = true;
    activeDrawingPointerId = e.pointerId;

    const p = screenToCanvasCoords(e.clientX, e.clientY);
    lastX = p.x;
    lastY = p.y;
    startX = lastX;
    startY = lastY;

    const currentLayer = getCurrentLayer();
    previewImageData = currentLayer.ctx.getImageData(0, 0, drawingCanvas.width, drawingCanvas.height);

    if (currentTool === 'bucket') {
        floodFill(Math.round(lastX), Math.round(lastY), layers[currentLayerIndex].color);
        isDrawing = false;
        activeDrawingPointerId = null;
    }
}

function drawToPointer(e) {
    if (!isDrawing || e.pointerId !== activeDrawingPointerId) return;
    if (e.pointerType !== 'touch' && !(e.buttons & 1)) return;
    if (e.pointerType === 'touch' && blockTouchDrawing) return;

    const p = screenToCanvasCoords(e.clientX, e.clientY);
    const x = p.x;
    const y = p.y;
    const layerCtx = getCurrentLayer().ctx;

    layerCtx.save();

    if (currentTool === 'brush' || currentTool === 'eraser') {
        if (currentTool === 'eraser') {
            layerCtx.globalCompositeOperation = 'destination-out';
            layerCtx.strokeStyle = 'rgba(0,0,0,1)';
        } else {
            applySegmentClip(layerCtx);
            layerCtx.globalCompositeOperation = 'source-over';
            layerCtx.strokeStyle = layers[currentLayerIndex].color;
        }

        layerCtx.lineWidth = parseInt(brushSizeInput.value);
        layerCtx.lineCap = 'round';
        layerCtx.lineJoin = 'round';
        layerCtx.beginPath();
        layerCtx.moveTo(lastX, lastY);
        layerCtx.lineTo(x, y);
        layerCtx.stroke();
        lastX = x;
        lastY = y;
        layerCtx.restore();
        updateCanvasAndPreview();
    } else if (currentTool === 'line') {
        layerCtx.putImageData(previewImageData, 0, 0);
        layerCtx.globalCompositeOperation = 'destination-out';
        layerCtx.strokeStyle = 'rgba(0,0,0,1)';
        layerCtx.lineWidth = parseInt(brushSizeInput.value);
        layerCtx.lineCap = 'round';
        layerCtx.beginPath();
        layerCtx.moveTo(startX, startY);
        layerCtx.lineTo(x, y);
        layerCtx.stroke();
        layerCtx.restore();
        updateCanvasAndPreview();
    } else {
        layerCtx.restore();
    }
}

function finishDrawing() {
    if (!isDrawing) return;

    if (autoDeleteDetached && (currentTool === 'eraser' || currentTool === 'line')) {
        cutDetachedAreas();
        updateCanvasAndPreview();
    }

    isDrawing = false;
    activeDrawingPointerId = null;
}

function startPinch() {
    const points = Array.from(touchPointers.values()).slice(0, 2);
    if (points.length < 2) return;

    const [t0, t1] = points;
    const startDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
    const centerClientX = (t0.clientX + t1.clientX) / 2;
    const centerClientY = (t0.clientY + t1.clientY) / 2;
    const rect = drawingCanvas.getBoundingClientRect();
    const px = (centerClientX - rect.left) / scale;
    const py = (centerClientY - rect.top) / scale;

    isPinching = true;
    pinchData = {
        startDist,
        initialScale: scale,
        panOriginOffsetX: offsetX,
        panOriginOffsetY: offsetY,
        startCenterClientX: centerClientX,
        startCenterClientY: centerClientY,
        startPx: px,
        startPy: py
    };
}

function movePinch() {
    if (!isPinching || !pinchData) return;

    const points = Array.from(touchPointers.values()).slice(0, 2);
    if (points.length < 2) return;

    const [t0, t1] = points;
    const newDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
    const centerClientX = (t0.clientX + t1.clientX) / 2;
    const centerClientY = (t0.clientY + t1.clientY) / 2;
    const scaleFactor = newDist / pinchData.startDist;
    const newScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, pinchData.initialScale * scaleFactor));
    const dxCenter = centerClientX - pinchData.startCenterClientX;
    const dyCenter = centerClientY - pinchData.startCenterClientY;
    const deltaScale = newScale - pinchData.initialScale;

    offsetX = pinchData.panOriginOffsetX + dxCenter - deltaScale * (pinchData.startPx - drawingCanvas.offsetWidth / 2);
    offsetY = pinchData.panOriginOffsetY + dyCenter - deltaScale * (pinchData.startPy - drawingCanvas.offsetHeight / 2);
    scale = newScale;
    updateTransformStyle();
    clampPan();
}

function startTouchPan(pointerId, point) {
    isPanning = true;
    activePanPointerId = pointerId;
    panStartX = point.clientX;
    panStartY = point.clientY;
    panOriginOffsetX = offsetX;
    panOriginOffsetY = offsetY;
    updateTransformStyle();
}

function handlePointerDown(e) {
    if (e.type === 'pointerdown' && typeof drawingCanvas.setPointerCapture === 'function') {
        drawingCanvas.setPointerCapture(e.pointerId);
    }

    if (e.pointerType === 'touch') {
        touchPointers.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
        if (touchPointers.size === 2) {
            if (isDrawing && touchPointers.has(activeDrawingPointerId)) finishDrawing();
            if (isPanning && touchPointers.has(activePanPointerId)) {
                isPanning = false;
                activePanPointerId = null;
                updateTransformStyle();
            }
            startPinch();
        } else if (touchPointers.size === 1 && !isDrawing && !isPanning) {
            if (blockTouchDrawing) {
                startTouchPan(e.pointerId, e);
            } else {
                beginDrawing(e);
            }
        }
        return;
    }

    if (e.button === 1 && e.pointerType === 'mouse') {
        isPanning = true;
        activePanPointerId = e.pointerId;
        panStartX = e.clientX;
        panStartY = e.clientY;
        panOriginOffsetX = offsetX;
        panOriginOffsetY = offsetY;
        updateTransformStyle();
        e.preventDefault();
        return;
    }

    if (e.button !== 0 || isDrawing || isPanning) return;
    beginDrawing(e);
}

function handlePointerMove(e) {
    if (e.pointerType === 'touch' && touchPointers.has(e.pointerId)) {
        touchPointers.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
        if (isPinching) {
            movePinch();
        } else if (isPanning && e.pointerId === activePanPointerId) {
            offsetX = panOriginOffsetX + e.clientX - panStartX;
            offsetY = panOriginOffsetY + e.clientY - panStartY;
            clampPan();
        } else {
            drawToPointer(e);
        }
        return;
    }

    if (isPanning && e.pointerId === activePanPointerId) {
        offsetX = panOriginOffsetX + e.clientX - panStartX;
        offsetY = panOriginOffsetY + e.clientY - panStartY;
        clampPan();
        return;
    }

    drawToPointer(e);
}

function handlePointerEnd(e) {
    if (e.pointerType === 'touch' && touchPointers.has(e.pointerId)) {
        touchPointers.delete(e.pointerId);
        if (isPinching) {
            if (touchPointers.size >= 2) {
                startPinch();
            } else {
                isPinching = false;
                pinchData = null;
                clampPan();
                if (blockTouchDrawing && touchPointers.size === 1) {
                    const [pointerId, point] = touchPointers.entries().next().value;
                    startTouchPan(pointerId, point);
                }
            }
        }
    }

    if (isPanning && e.pointerId === activePanPointerId) {
        isPanning = false;
        activePanPointerId = null;
        updateTransformStyle();
    }

    if (e.pointerId === activeDrawingPointerId) finishDrawing();
}

function handleLegacyTouchStart(e) {
    e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
        const touch = e.changedTouches[i];
        handlePointerDown({
            type: 'touchstart',
            pointerType: 'touch',
            pointerId: touch.identifier,
            clientX: touch.clientX,
            clientY: touch.clientY,
            button: 0
        });
    }
}

function handleLegacyTouchMove(e) {
    e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
        const touch = e.changedTouches[i];
        handlePointerMove({
            pointerType: 'touch',
            pointerId: touch.identifier,
            clientX: touch.clientX,
            clientY: touch.clientY
        });
    }
}

function handleLegacyTouchEnd(e) {
    e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
        const touch = e.changedTouches[i];
        handlePointerEnd({
            pointerType: 'touch',
            pointerId: touch.identifier
        });
    }
}

if (window.PointerEvent) {
    drawingCanvas.addEventListener('pointerdown', handlePointerDown);
    drawingCanvas.addEventListener('pointermove', handlePointerMove);
    drawingCanvas.addEventListener('pointerup', handlePointerEnd);
    drawingCanvas.addEventListener('pointercancel', handlePointerEnd);
    drawingCanvas.addEventListener('lostpointercapture', handlePointerEnd);
} else {
    drawingCanvas.addEventListener('touchstart', handleLegacyTouchStart, { passive: false });
    drawingCanvas.addEventListener('touchmove', handleLegacyTouchMove, { passive: false });
    drawingCanvas.addEventListener('touchend', handleLegacyTouchEnd, { passive: false });
    drawingCanvas.addEventListener('touchcancel', handleLegacyTouchEnd, { passive: false });
}

// Wheel: Zoom to mouse
drawingCanvas.addEventListener('wheel', (e) => {
    // only if pointer is over canvas
    e.preventDefault();

    const ZOOM_FACTOR = 1.12;
    const delta = e.deltaY < 0 ? ZOOM_FACTOR : 1 / ZOOM_FACTOR;

    const rect = drawingCanvas.getBoundingClientRect();
    // convert screen to canvas internal coords BEFORE change
    const px = (e.clientX - rect.left) / scale;
    const py = (e.clientY - rect.top) / scale;

    const newScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * delta));
    // adjust offset so that (px,py) remains under the cursor
    offsetX = offsetX - (newScale - scale) * (px - drawingCanvas.offsetWidth / 2);
    offsetY = offsetY - (newScale - scale) * (py - drawingCanvas.offsetHeight / 2);
    scale = newScale;
    updateTransformStyle();
    clampPan();
}, { passive: false });

// Keyboard shortcuts
document.addEventListener('keydown', e => {
    // Undo
    if (e.ctrlKey && !e.shiftKey && e.key === 'z') {
        e.preventDefault();
        undo();
    }

    // Redo
    if ((e.ctrlKey && e.key === 'y') || (e.ctrlKey && e.shiftKey && e.key === 'z')) {
        e.preventDefault();
        redo();
    }

    // Save
    if (e.ctrlKey && e.key === 's') {
        e.preventDefault();
        if (projectTitle === '') {
            openExportPopup();
            return;
        }
        saveProjectInBrowser();
    }
});

// background color button listener
bgColorBtn.addEventListener('click', () => {
    cpLayerIndex = -1;
    openColorPopup(canvasBgColor);
});

function getFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
}

async function enterFullscreen() {
    const root = document.documentElement;
    if (typeof root.requestFullscreen === 'function') {
        await root.requestFullscreen({ navigationUI: 'hide' });
        return;
    }

    if (typeof root.webkitRequestFullscreen === 'function') {
        await root.webkitRequestFullscreen();
        return;
    }

    throw new Error('Fullscreen mode is not supported by this browser.');
}

async function exitFullscreen() {
    if (typeof document.exitFullscreen === 'function') {
        await document.exitFullscreen();
        return;
    }

    if (typeof document.webkitExitFullscreen === 'function') {
        await document.webkitExitFullscreen();
        return;
    }

    throw new Error('Fullscreen mode cannot be exited by this browser.');
}

function fullscreenHistoryStateMatches() {
    const state = history.state;
    return Boolean(state && state[FULLSCREEN_HISTORY_KEY] === fullscreenHistoryToken);
}

function handleFullscreenChange() {
    const isFullscreen = Boolean(getFullscreenElement());
    fullscreenToggle.textContent = isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen';
    fullscreenToggle.setAttribute('aria-pressed', String(isFullscreen));

    if (isFullscreen && !fullscreenHistoryEntryActive) {
        fullscreenHistoryToken = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        try {
            history.pushState({
                [FULLSCREEN_HISTORY_KEY]: fullscreenHistoryToken,
                previousState: history.state
            }, '', location.href);
            fullscreenHistoryEntryActive = true;
        } catch (error) {
            fullscreenHistoryToken = null;
            console.error('Could not prepare browser back navigation for fullscreen mode.', error);
        }
        return;
    }

    if (!isFullscreen && fullscreenHistoryEntryActive) {
        const markerIsCurrent = fullscreenHistoryStateMatches();
        fullscreenHistoryEntryActive = false;
        fullscreenHistoryToken = null;
        if (markerIsCurrent) {
            ignoreFullscreenPopstate = true;
            history.back();
        }
    }
}

function handleFullscreenPopstate() {
    if (ignoreFullscreenPopstate) {
        ignoreFullscreenPopstate = false;
        return;
    }

    if (!fullscreenHistoryEntryActive || fullscreenHistoryStateMatches()) return;

    fullscreenHistoryEntryActive = false;
    fullscreenHistoryToken = null;
    if (getFullscreenElement()) {
        exitFullscreen().catch(error => {
            console.error('Could not exit fullscreen mode after browser back navigation.', error);
            alert(`Could not exit fullscreen mode: ${error.message}`);
        });
    }
}

fullscreenToggle.disabled = !(
    typeof document.documentElement.requestFullscreen === 'function'
    || typeof document.documentElement.webkitRequestFullscreen === 'function'
);
if (fullscreenToggle.disabled) {
    fullscreenToggle.title = 'Fullscreen mode is not supported by this browser.';
}
fullscreenToggle.setAttribute('aria-pressed', 'false');
fullscreenToggle.addEventListener('click', async () => {
    try {
        if (getFullscreenElement()) await exitFullscreen();
        else await enterFullscreen();
    } catch (error) {
        console.error('Could not change fullscreen mode.', error);
        alert(`Could not change fullscreen mode: ${error.message}`);
    }
});
document.addEventListener('fullscreenchange', handleFullscreenChange);
document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
window.addEventListener('popstate', handleFullscreenPopstate);

showGuidesInput.addEventListener('change', function () {
    showGuides = this.checked;
    updateCanvasAndPreview();
});

function addOpacitySliderListeners(input, setOpacity) {
    let pointerInteractionActive = false;
    const finishPointerInteraction = () => {
        if (!pointerInteractionActive) return;
        pointerInteractionActive = false;
        const value = Number(input.value);
        if (Math.abs(value - 0.5) <= 0.1 && value !== 0.5) {
            input.value = '0.5';
            setOpacity(0.5);
            renderDrawingCanvas();
        }
    };

    input.addEventListener('pointerdown', () => {
        pointerInteractionActive = true;
    });
    window.addEventListener('pointerup', () => {
        if (pointerInteractionActive) window.setTimeout(finishPointerInteraction, 0);
    });
    window.addEventListener('pointercancel', () => {
        pointerInteractionActive = false;
    });
    input.addEventListener('input', function () {
        let value = Number(this.value);
        if (pointerInteractionActive && Math.abs(value - 0.5) <= 0.1) {
            value = 0.5;
            this.value = String(value);
        }
        setOpacity(value);
        renderDrawingCanvas();
    });
}

addOpacitySliderListeners(selectedLayerOpacityInput, value => {
    selectedLayerOpacity = value;
});
addOpacitySliderListeners(otherLayerOpacityInput, value => {
    otherLayerOpacity = value;
});

autoDeleteDetachedInput.addEventListener('change', function () {
    autoDeleteDetached = this.checked;
});

blockTouchDrawingInput.addEventListener('change', function () {
    blockTouchDrawing = this.checked;
    if (blockTouchDrawing && isDrawing && touchPointers.has(activeDrawingPointerId)) {
        const pointerId = activeDrawingPointerId;
        const point = touchPointers.get(pointerId);
        finishDrawing();
        startTouchPan(pointerId, point);
    }
});

brushSizeInput.addEventListener('input', (e) => {
    brushValue.textContent = e.target.value;
});

// ensure canvas resizes with window
window.addEventListener('resize', () => {
    clearTimeout(window.__resizeTimeoutPreview);
    window.__resizeTimeoutPreview = setTimeout(() => {
        adjustCanvasViewportSize();
        resizeDrawingCanvas();
    }, 120);
});

window.addEventListener('beforeunload', (event) => {
    event.preventDefault();
    event.returnValue = '';
});

window.addEventListener('DOMContentLoaded', () => {
    syncUIStateFromDOM();
});

// Exponierte Funktionen (für onclicks)
window.addLayer = addLayer;
window.deleteLayer = deleteLayer;
window.copyLayer = copyLayer;
window.setLayerOpacity = setLayerOpacity;
window.toggleLayerVisibility = toggleLayerVisibility;
window.clearDrawing = clearDrawing;
window.loadProjectFromBrowser = loadProjectFromBrowser;
window.importProject = importProject;
window.openNewProjectPopup = openNewProjectPopup;
window.openExportPopup = openExportPopup;
window.saveProjectInBrowser = saveProjectInBrowser;
window.exportAsJSON = exportAsJSON;
window.exportAsPNG = exportAsPNG;
window.exportLayersAsPNG = exportLayersAsPNG;
window.setTool = setTool;
window.undo = undo;
window.redo = redo;

initialize();