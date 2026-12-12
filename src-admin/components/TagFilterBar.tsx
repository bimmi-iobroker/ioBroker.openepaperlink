import type React from 'react';
import { Grid, InputAdornment, MenuItem, TextField } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import type { ApView } from '../../src/lib/ui/ui-types';
import {
    NO_ROOM,
    SORT_LABELS,
    STATE_FILTER_LABELS,
    type RoomOption,
    type SortKey,
    type StateFilter,
    type TagFilter,
} from './logic/filter';
import type { UiContext } from './types';

const FIELD_SX = { '& .MuiInputBase-root': { minHeight: 44 } };

/**
 * Search, filters and sorting above the tag list.
 *
 * @param props current values and change handlers
 * @param props.ctx UI context
 * @param props.filter current filter
 * @param props.sort current sort key
 * @param props.rooms rooms used by the tags
 * @param props.hasNoRoom whether tags without room exist
 * @param props.aps access points
 * @param props.onFilter called with the new filter
 * @param props.onSort called with the new sort key
 * @returns the filter bar
 */
export default function TagFilterBar(props: {
    ctx: UiContext;
    filter: TagFilter;
    sort: SortKey;
    rooms: RoomOption[];
    hasNoRoom: boolean;
    aps: ApView[];
    onFilter: (filter: TagFilter) => void;
    onSort: (sort: SortKey) => void;
}): React.JSX.Element {
    const { ctx, filter } = props;
    const set = (patch: Partial<TagFilter>): void => props.onFilter({ ...filter, ...patch });
    return (
        <Grid
            container
            spacing={1}
            sx={{ mb: 2 }}
        >
            <Grid size={{ xs: 12, md: 4 }}>
                <TextField
                    fullWidth
                    size="small"
                    sx={FIELD_SX}
                    label={ctx.t('Search')}
                    placeholder={ctx.t('Alias, MAC or room')}
                    value={filter.search}
                    onChange={e => set({ search: e.target.value })}
                    slotProps={{
                        input: {
                            startAdornment: (
                                <InputAdornment position="start">
                                    <SearchIcon />
                                </InputAdornment>
                            ),
                        },
                    }}
                />
            </Grid>
            <Grid size={{ xs: 6, sm: 3, md: 2 }}>
                <TextField
                    select
                    fullWidth
                    size="small"
                    sx={FIELD_SX}
                    label={ctx.t('Room')}
                    value={filter.room}
                    onChange={e => set({ room: e.target.value })}
                >
                    <MenuItem value="">{ctx.t('All')}</MenuItem>
                    {props.rooms.map(room => (
                        <MenuItem
                            key={room.id}
                            value={room.id}
                        >
                            {room.name}
                        </MenuItem>
                    ))}
                    {props.hasNoRoom ? <MenuItem value={NO_ROOM}>{ctx.t('No room')}</MenuItem> : null}
                </TextField>
            </Grid>
            <Grid size={{ xs: 6, sm: 3, md: 2 }}>
                <TextField
                    select
                    fullWidth
                    size="small"
                    sx={FIELD_SX}
                    label={ctx.t('Access point')}
                    value={filter.ap}
                    onChange={e => set({ ap: e.target.value })}
                >
                    <MenuItem value="">{ctx.t('All')}</MenuItem>
                    {props.aps.map(ap => (
                        <MenuItem
                            key={ap.key}
                            value={ap.key}
                        >
                            {ap.alias || ap.key}
                        </MenuItem>
                    ))}
                </TextField>
            </Grid>
            <Grid size={{ xs: 6, sm: 3, md: 2 }}>
                <TextField
                    select
                    fullWidth
                    size="small"
                    sx={FIELD_SX}
                    label={ctx.t('State')}
                    value={filter.state}
                    onChange={e => set({ state: e.target.value as StateFilter })}
                >
                    {(Object.keys(STATE_FILTER_LABELS) as StateFilter[]).map(state => (
                        <MenuItem
                            key={state}
                            value={state}
                        >
                            {ctx.t(STATE_FILTER_LABELS[state])}
                        </MenuItem>
                    ))}
                </TextField>
            </Grid>
            <Grid size={{ xs: 6, sm: 3, md: 2 }}>
                <TextField
                    select
                    fullWidth
                    size="small"
                    sx={FIELD_SX}
                    label={ctx.t('Sort order')}
                    value={props.sort}
                    onChange={e => props.onSort(e.target.value as SortKey)}
                >
                    {(Object.keys(SORT_LABELS) as SortKey[]).map(key => (
                        <MenuItem
                            key={key}
                            value={key}
                        >
                            {ctx.t(SORT_LABELS[key])}
                        </MenuItem>
                    ))}
                </TextField>
            </Grid>
        </Grid>
    );
}
