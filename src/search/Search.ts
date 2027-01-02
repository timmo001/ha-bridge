import { Context, Effect, Layer, Predicate, Schema } from "effect";
import Fuse from "fuse.js";

// Ported from the dot CLI's Search service in timmo001/dotfiles, with a
// larger default limit, a looser gap and an offset for pagination, since a
// Home Assistant instance has far more items to search. Terms are matched
// one at a time like the Home Assistant frontend's multiTermSortedSearch.

// A schema can only check that a value is a function, not what it takes or
// returns.
const func = <F>() =>
  Schema.declare((value): value is F => Predicate.isFunction(value));

/** A weighted field searched by {@link SearchService.fuzzy}. */
export const SearchKey = <T, Name extends Schema.Schema<string>>(name: Name) =>
  Schema.Struct({
    /** Field name reported in {@link SearchResult.matched}. */
    name,
    /** Relative ranking weight; higher counts for more. */
    weight: Schema.Number,
    /** Field values for an item; arrays match each element separately. */
    getFn: func<(item: T) => string | readonly string[] | null | undefined>(),
  });

export type SearchKey<T, Name extends string = string> = ReturnType<
  typeof SearchKey<T, Schema.Schema<Name>>
>["Type"];

/** How scored results are pruned, ordered and cut. */
export const SelectOptions = Schema.Struct({
  /** Drop results scoring below this, from 1 to 100; default 40. */
  minScore: Schema.optional(Schema.Number),
  /** Drop results more than this many points below the best; default 30. */
  maxGap: Schema.optional(Schema.Number),
  /** Maximum results, applied after ranking and the offset; default 20. */
  limit: Schema.optional(Schema.Number),
  /** Results to skip after ranking; default 0. */
  offset: Schema.optional(Schema.Number),
});

export type SelectOptions = typeof SelectOptions.Type;

/** Tuning that overrides the {@link SearchService.fuzzy} defaults. */
export const SearchOverrides = Schema.Struct({
  ...SelectOptions.fields,
  /** Fuse match threshold per term, from 0 (exact) to 1 (anything); default 0.3. */
  threshold: Schema.optional(Schema.Number),
  /**
   * Points taken off when a query word appears only inside other words, such
   * as "her" in "weather"; typo matches are not affected. Default 25.
   */
  midWordPenalty: Schema.optional(Schema.Number),
  /** Shortest matched run of characters that counts; default 2. */
  minMatchCharLength: Schema.optional(Schema.Number),
  /**
   * Scores a match the same however long the field is. Fuse otherwise ranks
   * matches in long fields, such as log records, too low to keep. Default
   * false.
   */
  ignoreFieldNorm: Schema.optional(Schema.Boolean),
});

export type SearchOverrides = typeof SearchOverrides.Type;

/** Items, query and fields for one {@link SearchService.fuzzy} call. */
export const SearchInput = <
  Item extends Schema.Constraint,
  Name extends Schema.Schema<string>,
>(
  item: Item,
  name: Name,
) =>
  Schema.Struct({
    /** Items to search. */
    items: Schema.Array(item),
    /** Whitespace-separated terms; every term must match some field. */
    query: Schema.String,
    /** Searchable fields. */
    keys: Schema.Array(SearchKey<Item["Type"], Name>(name)),
    /** Name that breaks near-ties by length, so short exact names win. */
    primary: func<(item: Item["Type"]) => string>(),
    /** Tuning overrides. */
    overrides: Schema.optional(SearchOverrides),
  });

export type SearchInput<T, Name extends string = string> = ReturnType<
  typeof SearchInput<Schema.Schema<T>, Schema.Schema<Name>>
>["Type"];

/** One ranked search result. */
export const SearchResult = <
  Item extends Schema.Constraint,
  Name extends Schema.Schema<string>,
>(
  item: Item,
  name: Name,
) =>
  Schema.Struct({
    /** Matching item. */
    item,
    /** Relevance from 1 to 100; higher is closer. */
    score: Schema.Number,
    /** Fields that matched the query. */
    matched: Schema.Array(name),
  });

export type SearchResult<T, Name extends string = string> = ReturnType<
  typeof SearchResult<Schema.Schema<T>, Schema.Schema<Name>>
>["Type"];

/** Ranked results from one {@link SearchService.fuzzy} call. */
export const SearchResults = <
  Item extends Schema.Constraint,
  Name extends Schema.Schema<string>,
>(
  item: Item,
  name: Name,
) =>
  Schema.Struct({
    /** Results after the offset and within the limit, best first. */
    results: Schema.Array(SearchResult(item, name)),
    /** Close matches before the offset and limit were applied. */
    total: Schema.Number,
  });

export type SearchResults<T, Name extends string = string> = ReturnType<
  typeof SearchResults<Schema.Schema<T>, Schema.Schema<Name>>
>["Type"];

/**
 * Drops results far below the best, ranks the rest by score in bands of 5,
 * then by the shorter primary name, then applies the offset and limit.
 * Selecting already selected results again keeps the same order, so results
 * from separate searches can be merged.
 */
export const selectResults = <T, Name extends string>(
  scored: readonly SearchResult<T, Name>[],
  primary: (item: T) => string,
  options: SelectOptions = {},
): SearchResults<T, Name> => {
  const floor = Math.max(
    options.minScore ?? 40,
    Math.max(0, ...scored.map(({ score }) => score)) - (options.maxGap ?? 30),
  );

  const close = scored
    .filter(({ score }) => score >= floor)
    .toSorted(
      (a, b) =>
        Math.round(b.score / 5) - Math.round(a.score / 5) ||
        primary(a.item).length - primary(b.item).length ||
        b.score - a.score,
    );

  const offset = options.offset ?? 0;

  return {
    results: close.slice(offset, offset + (options.limit ?? 20)),
    total: close.length,
  };
};

/** Fuse.js-backed search with token matching across weighted fields. */
const fuseSearch = {
  /**
   * Typo-tolerant search, loose enough for ambiguous queries from agents and
   * people. Every query word must match some field. An empty query
   * matches nothing. See
   * {@link selectResults} for pruning and ordering. `total` counts every
   * close match so callers can say when more are available.
   */
  fuzzy: <T, Name extends string>({
    items,
    query,
    keys,
    primary,
    overrides = {},
  }: SearchInput<T, Name>) =>
    Effect.sync((): SearchResults<T, Name> => {
      const trimmed = query.trim();

      if (trimmed === "") return { results: [], total: 0 };

      // Fuse searches a list of strings without its keys, and then doesn't
      // say which key matched, so every item is wrapped.
      const fuse = new Fuse(
        items.map((item) => ({ item })),
        {
          keys: keys.map(({ name, weight, getFn }) => ({
            name,
            weight,
            getFn: ({ item }: { readonly item: T }) => getFn(item) ?? undefined,
          })),
          threshold: overrides.threshold ?? 0.3,
          minMatchCharLength: overrides.minMatchCharLength ?? 2,
          ignoreFieldNorm: overrides.ignoreFieldNorm ?? false,
          ignoreDiacritics: true,
          ignoreLocation: true,
          includeScore: true,
          includeMatches: true,
        },
      );

      const names = new Set<string>(keys.map(({ name }) => name));

      const normalise = (value: string) =>
        value
          .normalize("NFD")
          .replace(/\p{Diacritic}/gu, "")
          .toLowerCase();

      const terms = normalise(trimmed).split(/\s+/);

      const onlyMidWord = (item: T) => {
        const values = keys
          .flatMap(({ getFn }) => [getFn(item) ?? []].flat())
          .map(normalise);

        const words = values.flatMap((value) => value.split(/[^\p{L}\p{N}]+/u));

        return terms.some(
          (term) =>
            values.some((value) => value.includes(term)) &&
            !words.some((word) => word.startsWith(term)),
        );
      };

      const penalty = overrides.midWordPenalty ?? 25;

      const weights = new Map<string, number>(
        keys.map(({ name, weight }) => [name, weight]),
      );

      const topWeight = Math.max(...weights.values());

      // Fuse scores an exact match in any field as perfect, so a term is
      // scaled by the weight of the heaviest field it matched: matching only
      // an area ranks below matching the name.
      const keyFactor = (matched: ReadonlyArray<string | undefined>) =>
        Math.max(
          0,
          ...matched.map((key) =>
            key === undefined ? 0 : (weights.get(key) ?? 0) / topWeight,
          ),
        );

      // Each term is searched separately, as the frontend's quick bar does,
      // so terms spread across fields (a name and an area) still score well.
      // An item must match every term; its score is the mean term score.
      const perTerm = terms.map(
        (term) =>
          new Map(
            fuse.search(term).map(({ refIndex, score, matches }) => {
              const matched = (matches ?? []).map(({ key }) => key);

              return [
                refIndex,
                {
                  score: (1 - (score ?? 1)) * keyFactor(matched),
                  keys: matched,
                },
              ];
            }),
          ),
      );

      const [first = new Map(), ...rest] = perTerm;

      const scored = Array.from(first.keys()).flatMap(
        (index): Array<SearchResult<T, Name>> => {
          const matches = perTerm.map((term) => term.get(index));

          if (rest.some((term) => !term.has(index))) {
            return [];
          }

          const item = items[index];

          if (item === undefined) {
            return [];
          }

          const mean =
            matches.reduce((sum, match) => sum + (match?.score ?? 0), 0) /
            terms.length;

          return [
            {
              item,
              score: Math.max(
                1,
                Math.round(mean * 100) - (onlyMidWord(item) ? penalty : 0),
              ),
              matched: [
                ...new Set(matches.flatMap((match) => match?.keys ?? [])),
              ].filter(
                (key): key is Name => key !== undefined && names.has(key),
              ),
            },
          ];
        },
      );

      return selectResults(scored, primary, overrides);
    }).pipe(Effect.withSpan("Search.fuzzy")),
} as const;

/** Shared search over in-memory items. */
export type SearchService = typeof fuseSearch;

/** Effect service for {@link SearchService}. */
export class Search extends Context.Service<Search, SearchService>()(
  "ha-bridge/Search",
) {
  static readonly layer = Layer.succeed(Search, fuseSearch);
}
