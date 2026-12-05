// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/ko';
import shared from '../areas/shared/ko';
import prefs from '../areas/prefs/ko';
import cloud from '../areas/cloud/ko';
import chat from '../areas/chat/ko';
import shell from '../areas/shell/ko';
import main from '../areas/main/ko';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
