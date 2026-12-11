/**
 * react-native 的最小替身，供 Node 环境下的组件验证脚本使用。
 *
 * 为什么需要它：
 *   react-native 的包入口是 Flow 语法，Node 直接解析不了。
 *   而我们要验的组件（如 ErrorBoundary）只用到几个宿主组件，
 *   退化成字符串标签就够 react-test-renderer 渲染了 —— 逻辑（state、
 *   生命周期、onPress）全都是被测组件自己的真实代码，没有被替换。
 *
 * 注意：这只适合验证**纯逻辑**。真实原生行为（布局、手势、
 * StyleSheet 展开、无障碍树）在这里是缺失的，别用它替代真机测试。
 *
 * 新增用到别的 RN 组件时，在这里补一个同名导出即可。
 */

const React = require('react');

/** 宿主组件替身：原样透传 props 和 children */
const host = (name) => (props) =>
  React.createElement(name, props, props ? props.children : undefined);

module.exports = {
  View: host('View'),
  Text: host('Text'),
  Pressable: host('Pressable'),
  ScrollView: host('ScrollView'),
  ActivityIndicator: host('ActivityIndicator'),
  StyleSheet: {
    // 真实 StyleSheet.create 只做注册并返回引用；样式值本身不影响逻辑
    create: (obj) => obj,
    flatten: (s) => s,
    absoluteFill: {},
    hairlineWidth: 1,
  },
};