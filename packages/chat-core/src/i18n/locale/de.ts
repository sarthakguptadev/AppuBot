// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/de';
import shared from '../areas/shared/de';
import prefs from '../areas/prefs/de';
import cloud from '../areas/cloud/de';
import chat from '../areas/chat/de';
import shell from '../areas/shell/de';
import main from '../areas/main/de';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
