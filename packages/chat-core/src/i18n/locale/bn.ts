// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/bn';
import shared from '../areas/shared/bn';
import prefs from '../areas/prefs/bn';
import cloud from '../areas/cloud/bn';
import chat from '../areas/chat/bn';
import shell from '../areas/shell/bn';
import main from '../areas/main/bn';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
