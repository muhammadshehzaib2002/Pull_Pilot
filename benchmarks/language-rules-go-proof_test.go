// Authored proof for the confirmation panel; standard library only.
package languagerules

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"testing"
)

func readWithoutOpenError(path string) ([]byte, error) {
	f, _ := os.Open(path)
	defer f.Close()
	return io.ReadAll(f)
}

func readWithOpenError(path string) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(f)
}

func TestMissingFileReturnsDifferentErrorsWithoutPanic(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "missing-config.json")
	_, buggyError := readWithoutOpenError(missing)
	if !errors.Is(buggyError, os.ErrInvalid) {
		t.Fatalf("buggy reader: expected ErrInvalid, got %v", buggyError)
	}
	_, fixedError := readWithOpenError(missing)
	if !errors.Is(fixedError, os.ErrNotExist) {
		t.Fatalf("fixed reader: expected original missing-file error, got %v", fixedError)
	}
}

func TestBothReadersPreserveValidFileContents(t *testing.T) {
	file := filepath.Join(t.TempDir(), "config.json")
	want := []byte(`{"ready":true}`)
	if err := os.WriteFile(file, want, 0600); err != nil {
		t.Fatal(err)
	}
	for _, read := range []func(string) ([]byte, error){readWithoutOpenError, readWithOpenError} {
		got, err := read(file)
		if err != nil || string(got) != string(want) {
			t.Fatalf("valid file: got %q, error %v", got, err)
		}
	}
}
