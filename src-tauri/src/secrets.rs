//! The YouTube API key in Windows Credential Manager.

use crate::error::Result;
use windows::{
    core::{HSTRING, PWSTR},
    Win32::{
        Foundation::ERROR_NOT_FOUND,
        Security::Credentials::{
            CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE,
            CRED_TYPE_GENERIC,
        },
    },
};

pub fn read(name: &str) -> Result<Option<String>> {
    let mut found: *mut CREDENTIALW = std::ptr::null_mut();
    unsafe {
        if let Err(e) = CredReadW(&HSTRING::from(name), CRED_TYPE_GENERIC, None, &mut found) {
            return if e.code() == ERROR_NOT_FOUND.to_hresult() { Ok(None) } else { Err(e.into()) };
        }
        let blob = std::slice::from_raw_parts(
            (*found).CredentialBlob,
            (*found).CredentialBlobSize as usize,
        );
        let secret = String::from_utf8_lossy(blob).into_owned();
        CredFree(found.cast());
        Ok(Some(secret))
    }
}

pub fn write(name: &str, secret: &str) -> Result<()> {
    let mut target: Vec<u16> = name.encode_utf16().chain([0]).collect();
    let mut blob = secret.as_bytes().to_vec();
    let credential = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: PWSTR(target.as_mut_ptr()),
        CredentialBlobSize: blob.len() as u32,
        CredentialBlob: blob.as_mut_ptr(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        ..Default::default()
    };
    Ok(unsafe { CredWriteW(&credential, 0) }?)
}

pub fn delete(name: &str) -> Result<()> {
    match unsafe { CredDeleteW(&HSTRING::from(name), CRED_TYPE_GENERIC, None) } {
        Err(e) if e.code() != ERROR_NOT_FOUND.to_hresult() => Err(e.into()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn stores_replaces_and_deletes() {
        let name = format!("music-player-test-{}", std::process::id());
        assert_eq!(super::read(&name), Ok(None));
        super::write(&name, "first").unwrap();
        super::write(&name, "second").unwrap();
        assert_eq!(super::read(&name), Ok(Some("second".into())));
        super::delete(&name).unwrap();
        super::delete(&name).unwrap();
        assert_eq!(super::read(&name), Ok(None));
    }
}
