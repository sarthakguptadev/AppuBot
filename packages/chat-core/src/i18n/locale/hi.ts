// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/hi';
import shared from '../areas/shared/hi';
import prefs from '../areas/prefs/hi';
import cloud from '../areas/cloud/hi';
import chat from '../areas/chat/hi';
import shell from '../areas/shell/hi';
import main from '../areas/main/hi';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
