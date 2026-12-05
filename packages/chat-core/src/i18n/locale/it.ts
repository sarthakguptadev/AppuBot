// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/it';
import shared from '../areas/shared/it';
import prefs from '../areas/prefs/it';
import cloud from '../areas/cloud/it';
import chat from '../areas/chat/it';
import shell from '../areas/shell/it';
import main from '../areas/main/it';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
