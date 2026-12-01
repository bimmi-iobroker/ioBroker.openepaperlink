import { encode } from 'jpeg-js';
import { rasterToRgb, type Raster } from '../raster';

/**
 * Encodes a raster as baseline JPEG with quality 100 and no chroma subsampling (4:4:4), the format the AP accepts
 * for `/imgupload`.
 *
 * @param raster - raster
 */
export function encodeJpeg(raster: Raster): Buffer {
    const rgb = rasterToRgb(raster);
    const rgba = Buffer.alloc(raster.width * raster.height * 4);
    for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
        rgba[j] = rgb[i];
        rgba[j + 1] = rgb[i + 1];
        rgba[j + 2] = rgb[i + 2];
        rgba[j + 3] = 255;
    }
    return encode({ width: raster.width, height: raster.height, data: rgba }, 100).data;
}
