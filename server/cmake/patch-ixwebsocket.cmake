# IXWebSocket's PATCH_COMMAND (../CMakeLists.txt), run in its source folder; the same patch as Simplicial's.
# Its Socket (12.1.0, and 13.0.0) is closed by whichever thread's send finds the page gone, while the connection's own
# thread may be about to read it, by its number. The next connection gets that number, and the thread of the one before
# read from it: a new page's request never arrived, nor an answer of paperboatd's. Here close() only shuts the
# connection, and its number is let go with the Socket, when no thread uses it.
# Both threads then find the connection closed at once: each gets a copy of the reason for it, made under its lock, where
# one had a reference to the text that the other may be writing.
function(patched file from to)
  file(READ "${file}" text)
  string(FIND "${text}" "${to}" done)
  if(done EQUAL -1)
    string(FIND "${text}" "${from}" at)
    if(at EQUAL -1)
      message(FATAL_ERROR "${file} is not the one this patch is for (server/cmake/patch-ixwebsocket.cmake)")
    endif()
    string(REPLACE "${from}" "${to}" text "${text}")
    file(WRITE "${file}" "${text}")
  endif()
endfunction()

patched(ixwebsocket/IXSocket.h
"        std::atomic<int> _sockfd;
"
"        std::atomic<int> _sockfd;
        int _shutfd = -1; // closed: let go with this Socket
")
patched(ixwebsocket/IXSocket.cpp
"    Socket::~Socket()
    {
        close();
"
"    Socket::~Socket()
    {
        close();
        if (_shutfd != -1) closeSocket(_shutfd);
")
patched(ixwebsocket/IXSocket.cpp
"        closeSocket(_sockfd);
        _sockfd = -1;
"
"#ifdef _WIN32
        ::shutdown(_sockfd, SD_BOTH);
#else
        ::shutdown(_sockfd, SHUT_RDWR);
#endif
        _shutfd = _sockfd;
        _sockfd = -1;
")
patched(ixwebsocket/IXWebSocketTransport.h
"        const std::string& getCloseReason() const;
"
"        std::string getCloseReason() const;
")
patched(ixwebsocket/IXWebSocketTransport.cpp
"    const std::string& WebSocketTransport::getCloseReason() const
"
"    std::string WebSocketTransport::getCloseReason() const
")
