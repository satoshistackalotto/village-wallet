/**
 * @format
 */

// SECURITY (v2.5.1): these two imports MUST stay first, before anything that loads ethers.
// React Native has no built-in secure random number source; this adds one
// (crypto.getRandomValues backed by Android's SecureRandom). ethers and crypto-js need it
// for anything random, such as creating new wallets or encrypting new cards.
import 'react-native-get-random-values';
import '@ethersproject/shims';

import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';

AppRegistry.registerComponent(appName, () => App);
