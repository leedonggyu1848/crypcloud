package io.crypcloud.library.query.search;

import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
class SearchController {
    private final SearchIndex index;

    SearchController(SearchIndex index) {
        this.index = index;
    }

    @GetMapping("/api/search-index")
    SearchIndex.IndexDelta searchIndex(
            @RequestParam(required = false) Long since,
            @RequestParam(required = false) UUID after,
            @RequestParam(defaultValue = "false") boolean directories) {
        return index.load(since, after, directories);
    }
}
