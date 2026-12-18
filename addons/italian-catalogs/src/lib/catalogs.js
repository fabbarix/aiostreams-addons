"use strict";
// The catalogs: what Stremio is told about them (manifest) and the TMDB discover query behind each.

// TMDB's genre ids. Fixed lists: the manifest must not depend on TMDB answering at start.
const MOVIE_GENRES = {
  Action: 28,
  Adventure: 12,
  Animation: 16,
  Comedy: 35,
  Crime: 80,
  Documentary: 99,
  Drama: 18,
  Family: 10751,
  Fantasy: 14,
  History: 36,
  Horror: 27,
  Music: 10402,
  Mystery: 9648,
  Romance: 10749,
  "Science Fiction": 878,
  "TV Movie": 10770,
  Thriller: 53,
  War: 10752,
  Western: 37,
};
const SERIES_GENRES = {
  "Action & Adventure": 10759,
  Animation: 16,
  Comedy: 35,
  Crime: 80,
  Documentary: 99,
  Drama: 18,
  Family: 10751,
  Kids: 10762,
  Mystery: 9648,
  News: 10763,
  Reality: 10764,
  "Sci-Fi & Fantasy": 10765,
  Soap: 10766,
  Talk: 10767,
  "War & Politics": 10768,
  Western: 37,
};

const today = () => new Date().toISOString().slice(0, 10);
const invert = (genres) => Object.fromEntries(Object.entries(genres).map(([name, id]) => [id, name]));

// settings: movieLatestMinVotes, moviePopularMinVotes, seriesLatestMinVotes, seriesPopularMinVotes,
// seriesExcludedGenres (names; left out of the series catalogs while no genre is picked).
function buildCatalogs(settings) {
  const excluded = settings.seriesExcludedGenres.map((name) => SERIES_GENRES[name]).filter(Boolean);
  const movie = { type: "movie", tmdbType: "movie", path: "/discover/movie", genres: MOVIE_GENRES, genreNames: invert(MOVIE_GENRES), excluded: [] };
  const series = { type: "series", tmdbType: "tv", path: "/discover/tv", genres: SERIES_GENRES, genreNames: invert(SERIES_GENRES), excluded };
  return [
    {
      ...movie,
      id: "italian-movies-latest",
      name: "Italian Latest",
      // Without a floor the newest entries are mostly titles nobody has seen yet (and shorts).
      query: () => ({
        sort_by: "primary_release_date.desc",
        "primary_release_date.lte": today(),
        "vote_count.gte": settings.movieLatestMinVotes,
      }),
    },
    {
      ...movie,
      id: "italian-movies-popular",
      name: "Italian Popular",
      query: () => ({ sort_by: "popularity.desc", "vote_count.gte": settings.moviePopularMinVotes }),
    },
    {
      ...series,
      id: "italian-series-latest",
      name: "Italian Latest",
      query: () => ({
        sort_by: "first_air_date.desc",
        "first_air_date.lte": today(),
        "vote_count.gte": settings.seriesLatestMinVotes,
      }),
    },
    {
      ...series,
      id: "italian-series-popular",
      name: "Italian Popular",
      query: () => ({ sort_by: "popularity.desc", "vote_count.gte": settings.seriesPopularMinVotes }),
    },
  ];
}

function buildManifest(catalogs, version) {
  return {
    id: "community.aiostreams-addons.italian-catalogs",
    version,
    name: "Italian Catalogs",
    description: "Latest and popular Italian-language movies and series from TMDB, each with a genre filter.",
    resources: ["catalog"],
    types: ["movie", "series"],
    idPrefixes: ["tt"],
    catalogs: catalogs.map((c) => ({
      type: c.type,
      id: c.id,
      name: c.name,
      extra: [
        { name: "genre", options: Object.keys(c.genres), isRequired: false },
        { name: "skip", isRequired: false },
      ],
      // The same for clients older than the "extra" notation.
      extraSupported: ["genre", "skip"],
      genres: Object.keys(c.genres),
    })),
    behaviorHints: { configurable: false, configurationRequired: false },
  };
}

module.exports = { MOVIE_GENRES, SERIES_GENRES, buildCatalogs, buildManifest };
