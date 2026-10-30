#!/usr/bin/env node
/**
 * generate-icon.mjs
 * 
 * Converts the EWL Tools Manager Logo SVG to PNG icon format
 * for use in electron-builder (taskbar, installer, etc).
 * 
 * Requires: sharp npm package
 * Run: node scripts/generate-icon.mjs
 */

import sharp from 'sharp';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.dirname(__dirname);
const logoDir = path.join(projectRoot, 'logo');
const svgPath = path.join(logoDir, 'EWL Tools Manager Logo Rounded.svg');
const pngPath = path.join(logoDir, 'EWL_Tools_Manager_Logo.png');

async function generateIcon() {
  try {
    console.log(`Converting SVG to PNG: ${svgPath} → ${pngPath}`);
    
    // 1024x1024: macOS requires >= 512x512; Windows downsamples as needed.
    await sharp(svgPath, { density: 384 })
      .resize(1024, 1024, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toFile(pngPath);
    
    console.log(`✓ Generated ${pngPath}`);
  } catch (err) {
    console.error('❌ Icon generation failed:', err.message);
    process.exit(1);
  }
}

generateIcon();
