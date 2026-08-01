import binascii
import hmac
import hashlib
import zlib
import os
import glob
from Crypto.Cipher import AES

# Key provided by the user
KEY_HEX = ""

def _derive_main_enc_key(key_stream):
    intermediate_hmac = hmac.new(b'\x00' * 32, key_stream, hashlib.sha256).digest()
    key = hmac.new(intermediate_hmac, b"backup encryption\x01", hashlib.sha256).digest()
    return key

def decrypt_file(input_path, output_path, key_hex):
    key_stream = binascii.unhexlify(key_hex)
    main_key = _derive_main_enc_key(key_stream)
    
    with open(input_path, 'rb') as f:
        database = f.read()
    
    if len(database) < 191:
        print(f"Skipping {input_path}: File too small.")
        return False

    # Determine database type based on filename
    filename = os.path.basename(input_path).lower()
    if filename.startswith("wa"):
        # Contact database
        iv = database[7:23]
        db_offset = database[0] + 1
    else:
        # Message database (default)
        iv = database[8:24]
        db_offset = database[0] + 2
    
    db_ciphertext = database[db_offset:]
    FOOTER_SIZE = 32
    
    if len(db_ciphertext) <= FOOTER_SIZE:
        print(f"Skipping {input_path}: Invalid ciphertext length.")
        return False

    actual_ciphertext = db_ciphertext[:-FOOTER_SIZE]
    tag = db_ciphertext[-FOOTER_SIZE : -FOOTER_SIZE + 16]
    
    cipher = AES.new(main_key, AES.MODE_GCM, nonce=iv)
    try:
        db_compressed = cipher.decrypt_and_verify(actual_ciphertext, tag)
        db = zlib.decompress(db_compressed)
        with open(output_path, 'wb') as f:
            f.write(db)
        return True
    except Exception as e:
        print(f"Error decrypting {input_path}: {e}")
        return False

def main():
    result_dir = "result"
    if not os.path.exists(result_dir):
        os.makedirs(result_dir)
        print(f"Created directory: {result_dir}")

    crypt_files = glob.glob("*.crypt15")
    if not crypt_files:
        print("No .crypt15 files found.")
        return

    print(f"Found {len(crypt_files)} files. Starting decryption...")
    for file_path in crypt_files:
        # Remove .crypt15 extension for output filename
        output_name = file_path.replace(".crypt15", "")
        output_path = os.path.join(result_dir, output_name)
        
        if decrypt_file(file_path, output_path, KEY_HEX):
            print(f"SUCCESS: {file_path} -> {output_path}")
        else:
            print(f"FAILED: {file_path}")

if __name__ == "__main__":
    main()
