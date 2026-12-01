import { ApList, GhostPanel, TagList } from '../components';
import LayoutEditorLoader from '../components/editor/LayoutEditorLoader';
import { settingsPanel } from './SettingsPanel';

export default {
    TagList: settingsPanel(TagList),
    ApList: settingsPanel(ApList),
    GhostPanel: settingsPanel(GhostPanel),
    LayoutEditor: settingsPanel(LayoutEditorLoader),
};
