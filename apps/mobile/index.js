/**
 * Expo 入口。
 *
 * 用自己的 index.js 而不是 expo/AppEntry.js：
 * pnpm 的 node_modules 是符号链接结构，AppEntry.js 里的相对路径
 * `../../App` 会解析到 store 目录里去，找不到文件。
 * 显式 registerRootComponent 可以绕开这个问题。
 */

import { registerRootComponent } from 'expo';
// NativeWind：必须被 import 一次，Tailwind 编译产物才会进 bundle
import './global.css';
import App from './src/App';

registerRootComponent(App);
