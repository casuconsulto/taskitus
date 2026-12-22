// trackist rsn decoder wasm — built from this source, see
// docs/rsn-decoder.md for the license audit and rebuild steps.
//
// decoder: github.com/nwaples/rardecode/v2 (bsd-2-clause,
// copyright nicholas waples), an independent rar reader — not
// rarlab unrar, not 7-zip. handles rar 1.5-4.x (incl. solid,
// which is how snesmusic .rsn sets are packed) and rar5.
//
// this program runs only inside a web worker, only after the
// user opens/drops an .rsn. caps are enforced while streaming:
// entry count, per-entry bytes, total decompressed bytes.
// only .spc entries are returned; other entries are decoded
// through (solid streams require it) under the same total cap
// and reported by name as skipped. nothing is written anywhere.
package main

import (
	"bytes"
	"errors"
	"io"
	"strings"
	"syscall/js"

	"github.com/nwaples/rardecode/v2"
)

type caps struct {
	maxEntries int
	maxEntry   int64
	maxTotal   int64
	maxDict    int64
}

func fail(code, msg string) map[string]interface{} {
	return map[string]interface{}{
		"ok": false,
		"error": map[string]interface{}{
			"code": code, "message": msg,
		},
	}
}

func namedError(err error) map[string]interface{} {
	switch {
	case errors.Is(err, rardecode.ErrArchiveEncrypted),
		errors.Is(err, rardecode.ErrArchivedFileEncrypted),
		errors.Is(err, rardecode.ErrBadPassword):
		return fail("password", "this .rsn set is password-protected; trackist cannot open password-protected sets")
	case errors.Is(err, rardecode.ErrMultiVolume):
		return fail("multi-volume", "this .rsn set continues in another volume file; trackist opens single-file sets only")
	case errors.Is(err, rardecode.ErrDictionaryTooLarge):
		return fail("dictionary-too-large", "this .rsn set declares a decompression dictionary over the trackist cap")
	case errors.Is(err, rardecode.ErrNoSig),
		errors.Is(err, rardecode.ErrUnknownVersion),
		errors.Is(err, rardecode.ErrNoArchiveBlock):
		return fail("not-rar", "this file is not a rar archive, so it is not an .rsn set")
	case errors.Is(err, rardecode.ErrBadFileChecksum):
		return fail("checksum", "a track in this .rsn set failed its checksum; the archive is damaged")
	default:
		return fail("corrupt", "this .rsn set could not be decoded; it may be truncated or damaged ("+err.Error()+")")
	}
}

func decode(data []byte, c caps) map[string]interface{} {
	r, err := rardecode.NewReader(bytes.NewReader(data),
		rardecode.MaxDictionarySize(c.maxDict))
	if err != nil {
		return namedError(err)
	}
	entries := []interface{}{}
	skipped := []interface{}{}
	var total int64
	count := 0
	for {
		hdr, err := r.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return namedError(err)
		}
		count++
		if count > c.maxEntries {
			return fail("too-many-entries", "this .rsn set has more entries than the trackist cap")
		}
		if hdr.Encrypted || hdr.HeaderEncrypted {
			return fail("password", "this .rsn set is password-protected; trackist cannot open password-protected sets")
		}
		isSpc := !hdr.IsDir && strings.HasSuffix(
			strings.ToLower(hdr.Name), ".spc")
		if hdr.UnPackedSize > c.maxEntry && isSpc {
			return fail("entry-too-large", "a track in this .rsn set declares a size over the trackist per-track cap")
		}
		// read at most the remaining total budget + 1 byte, so a
		// lying header or a bomb is caught by actual bytes, not
		// by declared sizes alone.
		limit := c.maxTotal - total + 1
		if isSpc && limit > c.maxEntry+1 {
			limit = c.maxEntry + 1
		}
		var buf bytes.Buffer
		n, err := io.Copy(&buf, io.LimitReader(r, limit))
		if err != nil {
			return namedError(err)
		}
		total += n
		if total > c.maxTotal {
			return fail("total-too-large", "this .rsn set decompresses past the trackist total cap")
		}
		if isSpc && n > c.maxEntry {
			return fail("entry-too-large", "a track in this .rsn set decompresses past the trackist per-track cap")
		}
		if hdr.IsDir {
			continue
		}
		if !isSpc {
			skipped = append(skipped, hdr.Name)
			continue
		}
		u8 := js.Global().Get("Uint8Array").New(int(n))
		js.CopyBytesToJS(u8, buf.Bytes())
		entries = append(entries, map[string]interface{}{
			"name": hdr.Name, "size": float64(n), "data": u8,
		})
	}
	return map[string]interface{}{
		"ok": true, "entries": entries, "skipped": skipped,
		"totalBytes": float64(total),
	}
}

func main() {
	js.Global().Set("trackistRsnDecode", js.FuncOf(
		func(this js.Value, args []js.Value) interface{} {
			if len(args) < 2 {
				return fail("bad-call", "decoder called without data/caps")
			}
			data := make([]byte, args[0].Length())
			js.CopyBytesToGo(data, args[0])
			capArg := args[1]
			c := caps{
				maxEntries: capArg.Get("maxEntries").Int(),
				maxEntry:   int64(capArg.Get("maxEntryBytes").Float()),
				maxTotal:   int64(capArg.Get("maxTotalBytes").Float()),
				maxDict:    int64(capArg.Get("maxDictBytes").Float()),
			}
			return decode(data, c)
		}))
	select {}
}
