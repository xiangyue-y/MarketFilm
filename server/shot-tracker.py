"""Track a seeded product region in a sampled clip, separating background camera motion."""
import argparse
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import cv2
import numpy as np


def corners(image, mask, count):
    points = cv2.goodFeaturesToTrack(image, count, .012, 6, mask=mask.astype(np.uint8))
    if points is None:
        return np.empty((0, 2), np.float32)
    return points.reshape(-1, 2)


def advance(first, second, points, visible):
    result = points.copy()
    ids = np.flatnonzero(visible)
    if not len(ids):
        return result, visible.copy()
    seed = points[ids].reshape(-1, 1, 2)
    opts = {"winSize": (21, 21), "maxLevel": 3}
    found, valid, _ = cv2.calcOpticalFlowPyrLK(first, second, seed, None, **opts)
    returned, backward, _ = cv2.calcOpticalFlowPyrLK(second, first, found, None, **opts)
    alive = (valid.ravel() == 1) & (backward.ravel() == 1)
    alive &= np.linalg.norm(returned.reshape(-1, 2) - seed.reshape(-1, 2), axis=1) <= 1.25
    x, y = found[:, 0, :].T
    height, width = second.shape
    alive &= (x >= 2) & (x < width - 2) & (y >= 2) & (y < height - 2)
    result[ids] = found[:, 0, :]
    updated = np.zeros_like(visible)
    updated[ids] = alive
    return result, updated


def local_tracks(gray, initial, anchor):
    points = np.tile(initial[None], (len(gray), 1, 1))
    visible = np.zeros(points.shape[:2], dtype=bool)
    visible[anchor] = True
    for step in (1, -1):
        for i in range(anchor + step, len(gray) if step > 0 else -1, step):
            points[i], visible[i] = advance(gray[i - step], gray[i], points[i - step], visible[i - step])
    return points, visible


def neural_tracks(rgb, initial, anchor, weight, device):
    import torch
    from cotracker.predictor import CoTrackerPredictor

    model = CoTrackerPredictor(checkpoint=weight, v2=False, offline=True).eval().to(device)
    times = np.full((len(initial), 1), anchor, np.float32)
    queries = torch.from_numpy(np.column_stack((times, initial)))[None].to(device)
    video = torch.from_numpy(rgb.copy()).permute(0, 3, 1, 2)[None].to(device, dtype=torch.float32)
    with torch.inference_mode():
        points, visible = model(video, queries=queries, backward_tracking=True)
    return points[0].cpu().numpy(), visible[0].cpu().numpy().reshape(len(rgb), -1) > .5


def segment_masks(rgb, bounds, anchor, checkpoint, device):
    import torch
    from sam2.build_sam import build_sam2_video_predictor

    config = os.getenv('SHOT_TRACKER_SAM_CONFIG') or 'configs/sam2.1/sam2.1_hiera_t.yaml'
    predictor = build_sam2_video_predictor(config, checkpoint, device=device)
    masks = {}
    with TemporaryDirectory(prefix='xuzhen-sam-') as directory:
        for index, pixels in enumerate(rgb):
            cv2.imwrite(str(Path(directory) / f'{index:05d}.jpg'), cv2.cvtColor(pixels, cv2.COLOR_RGB2BGR))
        with torch.inference_mode():
            state = predictor.init_state(video_path=directory, offload_video_to_cpu=True, offload_state_to_cpu=True)
            predictor.add_new_points_or_box(state, frame_idx=anchor, obj_id=1, box=np.asarray(bounds, dtype=np.float32))
            for reverse in (False, True):
                for i, _, logits in predictor.propagate_in_video(state, start_frame_idx=anchor, reverse=reverse):
                    masks[i] = logits[0, 0].cpu().numpy() > 0
    return masks


def analyze(req):
    cv2.setNumThreads(2)
    cv2.setRNGSeed(42)
    size = int(req['side'])
    rgb = np.fromfile(req['raw'], dtype=np.uint8).reshape((-1, size, size, 3))
    gray = [cv2.cvtColor(frame, cv2.COLOR_RGB2GRAY) for frame in rgb]
    anchor = int(req['anchor'])
    box = req['box']
    x0, y0 = round(box['x'] * size / 1000), round(box['y'] * size / 1000)
    x1 = min(size, round((box['x'] + box['width']) * size / 1000))
    y1 = min(size, round((box['y'] + box['height']) * size / 1000))
    if x1 - x0 < 14 or y1 - y0 < 14:
        return {'status': 'uncertain', 'reason': '商品框太小，无法取得稳定关键点。'}

    device = os.getenv('SHOT_TRACKER_DEVICE', 'cpu')
    sam = os.getenv('SHOT_TRACKER_SAM_CHECKPOINT')
    cotracker = os.getenv('SHOT_TRACKER_COTRACKER_CHECKPOINT')
    masks = segment_masks(rgb, (x0, y0, x1, y1), anchor, sam, device) if sam else {}
    product = np.zeros((size, size), dtype=np.uint8)
    product[y0:y1, x0:x1] = 255
    if sam:
        product *= masks.get(anchor, np.zeros((size, size), dtype=bool))
    product = cv2.erode(product, np.ones((5, 5), np.uint8))
    available = np.ones((size, size), dtype=np.uint8) * 255
    available[max(0, y0 - 10):y1 + 10, max(0, x0 - 10):x1 + 10] = 0
    fg = corners(gray[anchor], product, 56)
    bg = corners(gray[anchor], available, 96)
    if len(fg) < 7 or len(bg) < 10:
        return {'status': 'uncertain', 'reason': '商品或背景纹理不足，无法分离主体与机位运动。'}
    initial = np.concatenate((fg, bg))
    if cotracker:
        points, visible = neural_tracks(rgb, initial, anchor, cotracker, device)
    else:
        points, visible = local_tracks(gray, initial, anchor)

    sequence = []
    mask_area = masks.get(anchor, product).astype(bool).sum()
    scale = max(x1 - x0, y1 - y0)
    for i, (row, active) in enumerate(zip(points, visible)):
        seconds = round(i / req['fps'], 3)
        missing = {'time': seconds, 'dx': None, 'dy': None, 'shape': None, 'area': None}
        kept = active[:len(fg)].copy()
        if sam:
            mask = masks.get(i)
            if mask is None or mask.sum() < .12 * mask_area:
                sequence.append({**missing, 'reason': 'mask'})
                continue
            for j in np.flatnonzero(kept):
                x, y = np.clip(np.round(row[j]).astype(int), 0, size - 1)
                kept[j] = mask[y, x]
        background = active[len(fg):]
        if kept.sum() < max(7, len(fg) * .35):
            sequence.append({**missing, 'reason': 'subject_points'})
            continue
        if background.sum() < max(10, len(bg) * .30):
            sequence.append({**missing, 'reason': 'background_points'})
            continue
        matrix, inliers = cv2.estimateAffinePartial2D(bg[background], row[len(fg):][background],
            method=cv2.RANSAC, ransacReprojThreshold=1.8)
        if matrix is None or inliers.mean() < .65 or not .35 < np.linalg.det(matrix[:, :2]) < 2.8:
            sequence.append({**missing, 'reason': 'camera_fit'})
            continue
        original = fg[kept]
        observed = row[:len(fg)][kept]
        registered = (observed - matrix[:, 2]) @ np.linalg.inv(matrix[:, :2]).T
        movement = np.median(registered - original, axis=0) / scale
        fit, _ = cv2.estimateAffinePartial2D(original, registered, method=cv2.RANSAC, ransacReprojThreshold=2)
        if fit is None:
            sequence.append({**missing, 'reason': 'subject_fit'})
            continue
        shape = np.median(np.linalg.norm(registered - (original @ fit[:, :2].T + fit[:, 2]), axis=1)) / scale
        area = float(masks[i].sum() / mask_area / np.linalg.det(matrix[:, :2])) if sam else None
        sequence.append({'time': seconds, 'dx': round(float(movement[0]), 4), 'dy': round(float(movement[1]), 4),
            'shape': round(float(shape), 4), 'area': round(area, 3) if area is not None else None})
    count = sum(item['dx'] is not None for item in sequence)
    return {'status': 'measured' if count >= 3 else 'uncertain', 'coverage': round(count / len(sequence) * 100),
        'anchorTime': round(anchor / req['fps'], 3), 'points': sequence,
        'tracker': 'CoTracker3' if cotracker else 'KLT', 'segmentation': 'SAM 2' if sam else 'none'}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('request', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    args.output.write_text(json.dumps(analyze(json.loads(args.request.read_text())), allow_nan=False))
